"""SAHI Trade API (docs.sahi.com) for the Option Simulator's chain (2026-12-21, owner: "hnn poora sahi ka add karo";
"usme bhot sari strike price milti hai"): one call gives every strike of an expiry with price, volume, OI, previous OI,
IV and Greeks, so OI change is exact and strikes outside the live Angel window still have prices.

* Keys come from env only: SAHI_KEY_ID, SAHI_SECRET, SAHI_TOTP_SECRET (locally from .env.sahi). Never logged.
* A token is minted with the authenticator code and lasts until the next 06:00 IST. The key allows 100 mints a trading
  day, shared with the owner's SAHI app, so the token is kept (in memory and in a file) and a refused mint waits
  MINT_RETRY_AFTER before another try.
* The chain endpoint allows 2 calls a second per user, shared with the SAHI app: one fetch per (underlying, expiry) at a
  time, cached CHAIN_TTL seconds, and call starts spaced CALL_GAP apart.
* Instruments are addressed by SAHI ids: the indices below, stocks from SAHI's public scrip master (NSE, series EQ).
* Prices and strikes arrive in paise.
"""
from __future__ import annotations

import asyncio
import base64
import csv
import hashlib
import hmac
import io
import json
import logging
import os
import re
import struct
import tempfile
import time
from datetime import datetime
from pathlib import Path

import httpx

log = logging.getLogger(__name__)

AUTH_URL = "https://apis.sahi.com/api/v1/apikeys/token"
API_BASE = "https://direct.sahi.com"
MASTER_URL = "https://assets.sahi.com/external/instruments.csv"
INDEX_IDS = {"NIFTY": "10854", "BANKNIFTY": "10829", "FINNIFTY": "10811", "MIDCPNIFTY": "11266"}
CHAIN_TTL = 3.0
CALL_GAP = 0.6
MINT_RETRY_AFTER = 120.0
TOKEN_MARGIN = 120.0
MASTER_TTL = 12 * 3600
TIMEOUT = 15.0
ENV_FILE = Path(__file__).resolve().parents[2] / ".env.sahi"
TOKEN_FILE = Path(os.environ.get("SAHI_TOKEN_FILE") or (Path(tempfile.gettempdir()) / "scanner_sahi_token.json"))


class SahiError(Exception):
    pass


def _load_env_file() -> None:
    """Fill missing SAHI_* env vars from .env.sahi (local runs). Values are never printed."""
    if not ENV_FILE.exists():
        return
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        m = re.match(r"\s*(SAHI_[A-Z_]+)\s*=\s*(.*?)\s*$", line)
        if m and not os.environ.get(m.group(1)):
            os.environ[m.group(1)] = m.group(2).strip().strip('"').strip("'")


def _creds() -> tuple[str, str, str] | None:
    _load_env_file()
    k, s, t = (os.environ.get(n, "").strip() for n in ("SAHI_KEY_ID", "SAHI_SECRET", "SAHI_TOTP_SECRET"))
    return (k, s, re.sub(r"\s+", "", t).upper()) if k and s and t else None


def configured() -> bool:
    return _creds() is not None


def totp(secret_b32: str, at: float | None = None, digits: int = 6, step: int = 30) -> str:
    """RFC 6238 code (SHA-1, 30 s), the same as an authenticator app."""
    key = base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8))
    counter = int((time.time() if at is None else at) // step)
    h = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    o = h[-1] & 0x0F
    return str((struct.unpack(">I", h[o:o + 4])[0] & 0x7FFFFFFF) % 10 ** digits).zfill(digits)


def paise(v) -> float | None:
    return None if v is None else round(float(v) / 100, 2)


class SahiClient:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self._transport = transport
        self._token: str | None = None
        self._token_exp = 0.0
        self._mint_failed_at = 0.0
        self.last_error: str | None = None
        self._auth_lock = asyncio.Lock()
        self._gap_lock = asyncio.Lock()
        self._last_start = 0.0
        self._chains: dict[tuple, tuple[float, dict]] = {}
        self._inflight: dict[tuple, asyncio.Task] = {}
        self._eq_ids: dict[str, str] = {}
        self._eq_at = 0.0
        self._eq_task: asyncio.Task | None = None

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(timeout=TIMEOUT, transport=self._transport, headers={"User-Agent": "scanner-option-sim"})

    # ---------------------------------------------------------------- token
    def _read_token_file(self) -> None:
        try:
            d = json.loads(TOKEN_FILE.read_text(encoding="utf-8"))
            if d.get("exp", 0) > time.time() + TOKEN_MARGIN:
                self._token, self._token_exp = d["token"], float(d["exp"])
        except (OSError, ValueError, KeyError):
            pass

    def _write_token_file(self) -> None:
        try:
            TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
            TOKEN_FILE.write_text(json.dumps({"token": self._token, "exp": self._token_exp}), encoding="utf-8")
        except OSError:
            pass

    async def _ensure_token(self) -> str:
        async with self._auth_lock:
            if self._token and time.time() < self._token_exp - TOKEN_MARGIN:
                return self._token
            self._read_token_file()
            if self._token and time.time() < self._token_exp - TOKEN_MARGIN:
                return self._token
            creds = _creds()
            if creds is None:
                raise SahiError("SAHI keys are not set")
            if self._mint_failed_at and time.time() - self._mint_failed_at < MINT_RETRY_AFTER:
                raise SahiError(self.last_error or "SAHI login failed; retrying shortly")
            key_id, secret, totp_secret = creds
            try:
                code = totp(totp_secret)
            except (ValueError, TypeError) as e:
                self._mint_failed_at, self.last_error = time.time(), "SAHI_TOTP_SECRET is not a valid authenticator key"
                raise SahiError(self.last_error) from e
            async with self._client() as c:
                try:
                    r = await c.post(AUTH_URL, json={"key_id": key_id, "secret": secret, "totp": code})
                except httpx.HTTPError as e:
                    self._mint_failed_at, self.last_error = time.time(), f"SAHI login failed: {type(e).__name__}"
                    raise SahiError(self.last_error) from e
            if r.status_code != 200:
                self._mint_failed_at, self.last_error = time.time(), f"SAHI login refused: HTTP {r.status_code}"
                raise SahiError(self.last_error)
            data = r.json()
            exp = time.time() + float(data.get("expires_in") or 3600)
            try:
                exp = datetime.fromisoformat(str(data["expires_at"])).timestamp()
            except (KeyError, ValueError):
                pass
            self._token, self._token_exp, self._mint_failed_at, self.last_error = data["access_token"], exp, 0.0, None
            self._write_token_file()
            log.info("SAHI token minted (valid until %s)", data.get("expires_at"))
            return self._token

    async def _get(self, path: str, params: dict) -> dict:
        for attempt in (1, 2, 3):
            token = await self._ensure_token()
            async with self._gap_lock:
                wait = CALL_GAP - (time.monotonic() - self._last_start)
                if wait > 0:
                    await asyncio.sleep(wait)
                self._last_start = time.monotonic()
            async with self._client() as c:
                try:
                    r = await c.get(f"{API_BASE}{path}", params=params, headers={"Authorization": f"Bearer {token}"})
                except httpx.HTTPError as e:
                    raise SahiError(f"SAHI request failed: {type(e).__name__}") from e
            if r.status_code == 200:
                self.last_error = None
                return r.json()
            if r.status_code == 401 and attempt == 1:  # token expired or revoked: mint once
                async with self._auth_lock:
                    if self._token == token:
                        self._token, self._token_exp = None, 0.0
                        try:
                            TOKEN_FILE.unlink()
                        except OSError:
                            pass
                continue
            if r.status_code == 429 and attempt < 3:
                await asyncio.sleep(1.5 * attempt)
                continue
            self.last_error = f"SAHI {path}: HTTP {r.status_code}"
            raise SahiError(self.last_error)
        raise SahiError("SAHI request failed")

    # ---------------------------------------------------------------- ids
    async def _load_master(self) -> dict[str, str]:
        async with self._client() as c:
            r = await c.get(MASTER_URL, timeout=120.0)
            r.raise_for_status()
        ids: dict[str, str] = {}
        for row in csv.DictReader(io.StringIO(r.text.lstrip("\ufeff"), newline="")):
            if row.get("segment") == "NSE" and row.get("series") == "EQ" and row.get("instrument_type") in ("STK", "ETF"):
                sym, sid = (row.get("symbol") or "").strip(), (row.get("id") or "").strip()
                if sym and sid.isdigit():
                    ids[sym] = sid
        return ids

    async def underlying_id(self, name: str) -> str | None:
        if name in INDEX_IDS:
            return INDEX_IDS[name]
        if not self._eq_ids or time.time() - self._eq_at > MASTER_TTL:
            if self._eq_task is None or self._eq_task.done():
                self._eq_task = asyncio.ensure_future(self._load_master())
            try:
                self._eq_ids, self._eq_at = await asyncio.shield(self._eq_task), time.time()
            except Exception as e:  # noqa: BLE001
                log.warning("SAHI scrip master unavailable: %s", type(e).__name__)
                if not self._eq_ids:
                    return None
        return self._eq_ids.get(name)

    # ---------------------------------------------------------------- chain
    async def chain(self, name: str, expiry: str) -> dict:
        """{"spot", "strikes": {strike: {"CE": leg, "PE": leg}}} with rupee prices; leg = [ltp, prev close, volume, OI,
        previous OI, IV (fraction), delta, gamma, theta, vega]."""
        key = (name, expiry)
        hit = self._chains.get(key)
        if hit and time.time() - hit[0] <= CHAIN_TTL:
            return hit[1]
        task = self._inflight.get(key)
        if task is None or task.done():
            task = self._inflight[key] = asyncio.ensure_future(self._fetch_chain(name, expiry))
        data = await asyncio.shield(task)
        if len(self._chains) > 60:
            self._chains.clear()
        self._chains[key] = (time.time(), data)
        return data

    async def _fetch_chain(self, name: str, expiry: str) -> dict:
        uid = await self.underlying_id(name)
        if uid is None:
            raise SahiError(f"SAHI has no id for {name}")
        res = await self._get("/v1/marketdata/optionchain", {"underlying_id": uid, "expiry": expiry})
        return parse_chain(res.get("data") or res)


def _leg(l: dict | None) -> list | None:
    if not l or not (l.get("last_trade_price") or l.get("open_interest")):  # never traded, nobody holds it: no data
        return None
    g = l.get("greeks") if isinstance(l.get("greeks"), dict) else {}
    iv = l.get("implied_volatility")
    iv = float(iv) if iv not in (None, "") else None
    if iv is not None and iv > 3:  # sent as a percentage
        iv /= 100

    def num(v):
        return None if v in (None, "") else float(v)

    return [paise(l.get("last_trade_price")), paise(l.get("prev_close_price")), num(l.get("volume_today")),
            num(l.get("open_interest")), num(l.get("prev_open_interest")), None if iv is None else round(iv, 4),
            *(None if num(g.get(k)) is None else round(num(g.get(k)), 4) for k in ("delta", "gamma", "theta", "vega"))]


def parse_chain(d: dict) -> dict:
    out: dict = {"spot": paise(d.get("last_price")), "strikes": {}}
    for row in d.get("strikes") or []:
        k = row.get("strike") if row.get("strike") is not None else row.get("strike_price")
        if k is None:
            continue
        strike = round(float(k) / 100, 2)
        out["strikes"][strike] = {"CE": _leg(row.get("ce")), "PE": _leg(row.get("pe"))}
    return out


client = SahiClient()
