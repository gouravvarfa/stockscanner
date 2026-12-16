import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LUCKY, PLANET } from "./numerology";

/**
 * Numerology guide (2026-12-16, owner: "ek guide har ek ke liye pass me rahega ... first time jo bhi dekhega uske liye
 * complex rahega", then "jo bhi number unko touch karu ek guide khule wah bhi hinglish me or proper").
 * Section headings have a small "?" (opens the explanation in place). Every number opens a guide window: what it is,
 * how YOUR number was worked out, what it means, its strengths, what to watch, and a tip - all in Hinglish.
 */

type Entry = { title: string; what: string; how?: string; read?: string; more?: string[] };

export const GUIDE: Record<string, Entry> = {
  // ---- core ----
  dob: { title: "Janam tithi se numbers", what: "Ye teen number sirf aapki date of birth se nikalte hain.", how: "Digits ko tab tak jodte hain jab tak ek digit na bache. Jaise 27 → 2+7 = 9." },
  lifePath: { title: "Life Path (Bhagya ka raasta)", what: "Sabse zaroori number. Ye batata hai aapki zindagi ki main disha, aapka swabhav aur aapko kya seekhna hai.", how: "Din, mahina aur saal ko alag-alag ek digit tak jodo, phir teeno ko jodo. 11, 22, 33 ko nahi todte (ye master numbers hain).", read: "Isi number ka matlab sabse pehle padhein." },
  birthday: { title: "Birthday number", what: "Janam se mila ek khaas hunar.", how: "Sirf janam ki tareekh. 14 tareekh → 1+4 = 5." },
  attitude: { title: "Attitude number", what: "Log aapse pehli baar milte hain to aap kaise lagte ho.", how: "Janam ki tareekh + mahina. 14 Dec → 14 + 12 = 26 → 2+6 = 8." },
  name: { title: "Naam se numbers", what: "Har akshar (letter) ka ek number hota hai. Naam ke saare letters jodkar ye numbers nikalte hain.", how: "A=1, B=2 … I=9, phir J=1 se dobara.", read: "Wahi naam likhein jis naam se log aapko jaante hain." },
  destiny: { title: "Destiny / Expression", what: "Aapki kaabiliyat — aap kis kaam ke liye bane ho.", how: "Poore naam ke saare letters jodkar." },
  soulUrge: { title: "Soul Urge (Dil ki ichha)", what: "Aap andar se sach me kya chahte ho.", how: "Naam ke sirf vowels (A, E, I, O, U) jodkar." },
  personality: { title: "Personality", what: "Bahar se log aapko kaisa dekhte hain.", how: "Naam ke sirf consonants (A, E, I, O, U ko chhodkar baaki letters) jodkar." },
  maturity: { title: "Maturity", what: "Umar badhne ke saath (40 ke baad) aapka kaunsa roop zyada ubharta hai.", how: "Life Path + Destiny." },
  letters: { title: "Letters ki value", what: "Naam ka har letter aur uska number. Halke rang wale letters vowels hain." },
  hiddenPassion: { title: "Hidden passion", what: "Naam me jo number sabse zyada baar aata hai — aapka sabse strong jhukaav." },
  karmicLessons: { title: "Karmic lessons", what: "Jo numbers aapke naam me bilkul nahi hain — ye gun is janam me seekhne hain." },
  mulank: { title: "Mulank aur Bhagyank", what: "Bharat me numbers padhne ka tareeka. Mulank = aapka swabhav, Bhagyank = aapki kismat.", how: "Mulank: janam ki tareekh jodkar (14 → 5). Bhagyank: poori date ke saare digit jodkar (14-12-1990 → 27 → 9). Har number ka ek grah, lucky din aur rang hota hai.", read: "Mitra (friendly) numbers aapke liye achhe maane jaate hain; kam friendly numbers se takraav ho sakta hai." },
  karmicDebt: { title: "Karmic debt (purana karz)", what: "Numerology me maana jaata hai ki kuch sabak hum pichhle janam se 'baaki' lekar aate hain — jaise koi karz jo is janam me chukana hai. Isi ko karmic debt kehte hain.",
    how: "Life Path, Birthday ya naam ka number jodte waqt, ek digit banne se pehle agar beech me 13, 14, 16 ya 19 aaye, to wahi karmic debt hai. Jaise tareekh 16 → 1+6 = 7, to ye '16/7' hai, sirf 7 nahi.",
    read: "Ye bad luck ya saza nahi hai. Bas us ek kshetra me aapko doosron se thodi zyada mehnat aur dhyan lagana padta hai — aur jab sabak seekh lete ho, wahi aapki sabse badi taaqat ban jaata hai.",
    more: [
      "Kyu hota hai: parampara kehti hai ki pichhle janam me kisi cheez ka galat istemal hua — 13 me aalas, 14 me aazadi ka galat use, 16 me ahankaar, 19 me power ka galat use. Is janam me wahi sabak dobara aata hai.",
      "13/4 — mehnat ka sabak: shortcut aur aalas nahi chalega, dheere aur lagataar kaam se hi safalta. Karein: roz ka routine, kaam poora karna.",
      "14/5 — aazadi ka sabak: zyada nasha, jaldbaazi, risk ya bina soche badlaav se nuksaan. Karein: self-control, har cheez me hadd. Trading me: overtrading aur bade position se bachein.",
      "16/7 — ahankaar ka sabak: achanak girawat ya badlaav aa sakta hai jo ego todta hai. Karein: vinamrata, sach bolna, rishton me imaandaari.",
      "19/1 — power ka sabak: sab kuch akele karne ki zid. Karein: madad maangna aur lena, doosron ki suniye.",
      "Agar aapke numbers me ye nahi hai to ye box dikhega hi nahi — matlab koi karmic debt nahi.",
    ] },
  // ---- cycles ----
  today: { title: "Aaj ke numbers", what: "Zindagi 9 saal ke chakra me chalti hai. Har saal, mahine aur din ka aapke liye ek number hota hai.", read: "Personal numbers sirf aapke hain. Universal numbers sabke liye ek jaise hain." },
  personalYear: { title: "Personal Year", what: "Is saal ki aapki main theme — saal bhar kis tarah ka kaam aur mood aapke liye chalega.", how: "Janam ki tareekh + janam ka mahina + chalu saal, sab jodkar. 1 = nayi shuruaat … 9 = khatam aur safai.", read: "1 wale saal me naye kaam shuru karein; 9 wale saal me purane kaam poore karein.",
    more: [
      "Ye aapke 9 saal ke chakra ki ek seedhi hai: 1 (beej bona) → 4 (mehnat) → 8 (fal aur paisa) → 9 (safai). Har saal agli seedhi aati hai.",
      "Ye aapke birthday se nahi, 1 January se badalta hai (zyada tar numerologist yahi maante hain).",
      "Saal ka number bada mausam hai, mahina us mausam ka ek hafta-jaisa hissa, aur din us din ka mood.",
    ] },
  personalMonth: { title: "Personal Month", what: "Is mahine ki aapki theme — Personal Year ke andar is mahine ka rang.", how: "Personal Year + mahine ka number (Jan = 1 … Dec = 12).",
    more: [
      "Ye har mahine ki 1 tareekh ko badalta hai.",
      "Saal ki theme hamesha upar rehti hai. Jaise saal 4 (mehnat) me mahina 5 (badlaav) ho to badlaav aayega, lekin mehnat wale dhang se.",
      "Planning ke liye: bade faisle aur nayi shuruaat 1 ya 8 wale mahine me, safai aur poora karna 9 wale mahine me.",
    ] },
  personalDay: { title: "Personal Day", what: "Aaj ka din aapke liye kaisa hai — aaj kis tarah ka kaam aasaan lagega aur kis cheez se bachna hai.", how: "Personal Month + aaj ki tareekh.",
    read: "Personal Day sabse chhota cycle hai. Ise din ki planning ke liye use karein, bade faisle ke liye Personal Year aur Month zyada maayne rakhte hain.",
    more: [
      "Ye roz raat 12 baje badalta hai. Isliye kal ka number aaj se ek aage hoga (9 ke baad phir 1).",
      "Universal Day sabke liye ek hai; Personal Day sirf aapka hai, kyunki isme aapki janam tareekh aur mahina judta hai.",
      "Market me: is number ko buy/sell ka signal na maanein. 20 saal ke data me kisi bhi din-number par market alag nahi chala (Market tab me test dekhein). Ise apne mood aur discipline ke liye use karein — jaise 5 wale din jaldbaazi se bachein, 4 wale din plan ke hisaab se chalein.",
      "Neeche 'Is mahine ke din' me har tareekh ka Personal Day diya hai — touch karke kisi bhi din ka matlab padh sakte hain.",
    ] },
  universalYear: { title: "Universal Year", what: "Is saal ka number — sabke liye ek jaisa. Duniya ka 'mausam'.", how: "Saal ke digit jodkar. 2026 → 2+0+2+6 = 10 → 1.",
    more: ["Personal numbers aapke liye hain; universal numbers sabke liye. Dono ek jaise ho to us theme ka asar zyada mana jaata hai."] },
  universalMonth: { title: "Universal Month", what: "Is mahine ka number — sabke liye ek jaisa.", how: "Universal Year + mahina." },
  universalDay: { title: "Universal Day", what: "Aaj ki date ka number — sabke liye ek jaisa. Market bhi isi se dekha jaata hai.", how: "Universal Month + aaj ki tareekh.",
    more: ["Agar aaj ka Universal Day aapke Life Path ya Mulank ke barabar ya dost number ho, to din aapke liye 'mel wala' mana jaata hai (Market tab ke 'Aapke liye' box me yahi dikhaya hai)."] },
  monthsCal: { title: "Mahine dar mahine", what: "Chune hue saal ke har mahine ka aapka number. ‹ › se doosre saal dekhein. Kisi mahine ko touch karke uska matlab padhein." },
  daysCal: { title: "Is mahine ke din", what: "Is mahine ki har tareekh ka aapka personal day — planning ke liye kaam ka." },
  nineYear: { title: "9 saal ka chakra", what: "Aane wale 9 saal ke aapke Personal Year — 1 (shuruaat) se 9 (poora) tak ek pura chakra." },
  // ---- life stages ----
  pinnacles: { title: "Pinnacles aur Challenges", what: "Zindagi ke 4 bade daur. Har daur me ek mauka (pinnacle) aur ek sabak (challenge) hota hai.", how: "Janam ke mahine, tareekh aur saal se. Pehla daur 36 minus Life Path ki umar par khatam hota hai.", read: "Jis line par \"now\" likha hai wo aapka abhi ka daur hai." },
  pinnacle: { title: "Pinnacle (daur ka mauka)", what: "Is daur me kis tarah ke mauke aur kaam aapke liye khulte hain." },
  challenge: { title: "Challenge (daur ka sabak)", what: "Is daur me kis baat par kaam karna hai.", how: "Do numbers ka antar (minus), isliye 0 se 8 tak." },
  periods: { title: "Period cycles", what: "Zindagi ke 3 lambe hisse: jawani (formative), beech ka samay (productive) aur baad ke saal (harvest).", how: "Janam ke mahine, tareekh aur saal se, isi kram me." },
  // ---- lo shu ----
  loshu: { title: "Lo Shu grid", what: "Purana Chinese 3×3 jaadui square, jo India me bahut chalta hai. Har khane me 1 se 9 me se ek number.", how: "Janam tithi ka har digit (saath me Mulank aur Bhagyank) apne khane me rakha jaata hai. 0 nahi gina jaata.", read: "Jo number kai baar hai (jaise 999) wo aapme strong hai. Khaali khana (—) = wo gun kam hai.",
    more: [
      "Example: 14-08-1990 → digits 1, 4, 8, 1, 9, 9 (0 nahi ginte). 1 do baar → khane me 11; 9 do baar → 99; 2, 3, 5, 6, 7 khaali.",
      "Har khane ka fix gun: 1 baat-cheet, 2 samajh, 3 yaaddasht, 4 planning, 5 balance, 6 parivaar, 7 kismat/seekhna, 8 paisa/detail, 9 energy.",
      "Khaali khana kami nahi, homework hai — us gun ko practice se badhaya ja sakta hai.",
      "Lines (planes): ek line ke teeno khane bhare ho to wo poori taaqat hai, jaise 4-5-6 = Golden Yog.",
    ] },
  loshuCell: { title: "Lo Shu ka khana", what: "Ye number aapki janam tithi me kitni baar hai, aur iska kya matlab hai." },
  planes: { title: "Planes (lines)", what: "Ek line ke teen khane ek 'plane' banate hain. Poori line (teeno number maujood) = aapki taaqat.", read: "Hara = poori line. Golden Yog (4-5-6) aur Silver Yog (2-5-8) parampara me shubh maane jaate hain." },
  // ---- match ----
  match: { title: "Do logon ka milan", what: "Aapke numbers ko kisi aur ke numbers se milata hai — partner, parivaar ya business ke liye.", read: "Friendly = numbers mel khaate hain; challenging = takraav ho sakta hai; neutral = na achha na bura." },
  // ---- market ----
  forYou: { title: "Aapke liye market", what: "Aapke Mulank, Bhagyank aur Life Path ke hisaab se kaunse numbers, din aur stocks aapse mel khaate hain.", how: "Stock ki NSE listing date ko uski janam tithi maan kar uska Life Path nikalte hain, phir aapke numbers se milate hain: same number = sabse achha, mitra number = achha, takraav wala = kamzor.", read: "Ye sirf numerology ka milan hai. Trade hamesha chart aur scanner ke signal se karein." },
  marketToday: { title: "Aaj ke market numbers", what: "Aaj ki date ke numbers, aur Nifty / Bank Nifty ko ek insaan maan kar unke numbers.", how: "Index ki 'janam tithi' uski base date hai: Nifty 50 = 3 Nov 1995, Nifty Bank = 1 Jan 2000." },
  coming: { title: "Aane wale trading din", what: "Agle har weekday ka universal number, aur us number wale din pehle Nifty kitni baar upar gaya.", read: "Hara = aam 54% se zyada, laal = kam. Ye antar bahut chhota hai — neeche ka test dekhein." },
  tests: { title: "Asli data par test", what: "Humne har number ko 20 saal ke NSE data par check kiya — kya sach me us number wale din market alag chalta hai?", how: "Din ko number ke hisaab se group kiya. Har group me: kitne din, average return, kitni baar upar band hua, move ka size, bade move.", read: "z batata hai number kitna alag hai. 2 se kam = aam chance, 2-3 = halka, 3+ = khaas. Abhi tak koi number khaas nahi nikla." },
  scannerStocks: { title: "Scanner stocks ke numbers", what: "Cup Breakout aur Value Buy ke stocks, unke apne numbers ke saath (NSE listing date = stock ki janam tithi).", read: "Filter se dekhein: aaj jinka personal day match karta hai, ya jo aapke Bhagyank ke mitra hain." },
  lookup: { title: "Stock dekhein", what: "Kisi bhi NSE stock ke numbers — listing date aur company ke naam se — aur wo aapse kitna match karta hai.", read: "Symbol ya company ka naam likhein aur list se chunein. Price daalein to number levels bhi dikhenge." },
  levels: { title: "Number levels", what: "Wo price jinke digit jodne par stock ka Life Path aata hai — Gann jaisa idea jo kuch traders dekhte hain.", read: "Laal = abhi ke price se neeche, hara = upar. Ye test nahi hue hain, support/resistance nahi maanein." },
};

// ---- Hinglish meaning of every number ------------------------------------------------------------------------------
export const NUMBER_HI: Record<number, { naam: string; gun: string; dhyan: string; kaam: string; tip: string }> = {
  1: { naam: "Leader (neta)", gun: "Aatmavishwas, khud faisle lena, naye kaam shuru karne ki himmat, aage rehna.", dhyan: "Zid, ahankaar, doosron ki na sunna, akelapan.", kaam: "Apna business, management, government, leadership wale role.", tip: "Doosron ki baat bhi suniye — team saath ho to aap aur aage jaate ho." },
  2: { naam: "Shantidoot (peacemaker)", gun: "Samajhdaari, sahyog, dil se sochna, rishton me mithas, diplomacy.", dhyan: "Zyada bhavuk hona, jaldi bura maan jaana, faisla lene me der.", kaam: "Partnership, counselling, HR, art, music, service.", tip: "Apni baat bhi khul kar rakhiye — har baar jhukna zaroori nahi." },
  3: { naam: "Communicator (vakta)", gun: "Bolne-likhne ka hunar, creativity, khushmizaaj, gyaan baantna.", dhyan: "Energy bikhar jaana, kharcha zyada, kaam adhoora chhodna.", kaam: "Teaching, media, marketing, writing, advice, consulting.", tip: "Ek waqt par ek kaam poora kijiye." },
  4: { naam: "Builder (nirmaata)", gun: "Mehnat, discipline, practical soch, bharosemand, system banana.", dhyan: "Achanak badlaav aana, rigid hona, zyada tension lena.", kaam: "Engineering, accounts, construction, technology, operations.", tip: "Badlaav ko apnaiye — har cheez plan ke hisaab se nahi chalti." },
  5: { naam: "Azaad panchhi (free spirit)", gun: "Tez dimaag, baat-cheet, business sense, naye anubhav ka shauk.", dhyan: "Bechaini, jaldbaazi, zyada risk lena, ek jagah na tikna.", kaam: "Trading, sales, travel, media, business, communication.", tip: "Bade faisle se pehle thoda rukiye aur sochiye." },
  6: { naam: "Palanhaar (nurturer)", gun: "Pyaar, zimmedari, parivaar ka dhyan, sundarta aur kala ka shauk.", dhyan: "Zyada dakhal dena, perfectionism, doosron ke liye khud ko bhool jaana.", kaam: "Design, hospitality, healthcare, teaching, luxury products.", tip: "Doosron ke saath apna khayal bhi rakhiye." },
  7: { naam: "Khojee (seeker)", gun: "Gehri soch, research, intuition, adhyatm, gyaan.", dhyan: "Akelapan, shak karna, logon se doori.", kaam: "Research, analysis, technology, spiritual kaam, writing.", tip: "Logon par bharosa karna aur apni baat share karna seekhiye." },
  8: { naam: "Achiever (safal)", gun: "Mehnat ka phal, paisa aur power sambhalna, dheeraj, bada sochna.", dhyan: "Result der se aana, tension, kaam ka bojh, kathorta.", kaam: "Finance, law, real estate, bade organisation, business.", tip: "Dheeraj rakhiye; shortcut mat lijiye — 8 dheere par pakka deta hai." },
  9: { naam: "Sevak (humanitarian)", gun: "Himmat, josh, daya, doosron ki madad, bada dil.", dhyan: "Gussa, jaldbaazi, jhagde.", kaam: "Army / police, sports, social work, medicine, leadership.", tip: "Gusse ko kaam ki energy me badaliye." },
  11: { naam: "Master 11 — Intuitive", gun: "2 ka uncha roop: tez intuition, prerna dena, doosron ko raasta dikhana.", dhyan: "Nervous tension, zyada sochna.", kaam: "Guidance, teaching, healing, creative kaam.", tip: "Apni andar ki aawaz par bharosa kijiye, par zameen se jude rahiye." },
  22: { naam: "Master 22 — Master builder", gun: "4 ka uncha roop: bade sapne ko zameen par utaarna.", dhyan: "Bahut zyada dabav aur zimmedari.", kaam: "Bade projects, institutions, business empire.", tip: "Bade lakshya ko chhote kadmon me baantiye." },
  33: { naam: "Master 33 — Master teacher", gun: "6 ka uncha roop: seva, sikhana, healing.", dhyan: "Khud ko bhool kar sabke liye jeena.", kaam: "Teaching, healing, social seva.", tip: "Seva kijiye par apni seema bhi rakhiye." },
};

export const MATCH_HI: Record<"friendly" | "neutral" | "challenging", string> = { friendly: "dost (achha mel)", neutral: "theek (na achha na bura)", challenging: "takraav (mehnat lagegi)" };
export const KARMIC_HI: Record<number, { short: string; kya: string }> = {
  13: { short: "mehnat ka sabak", kya: "shortcut nahi, lagataar mehnat se hi safalta" },
  14: { short: "aazadi aur control ka sabak", kya: "jaldbaazi aur zyada risk se bachein, har cheez me hadd rakhein" },
  16: { short: "ahankaar ka sabak", kya: "vinamrata rakhein, achanak badlaav se ghabraayein nahi" },
  19: { short: "akele sab karne ki zid ka sabak", kya: "madad lena seekhein, doosron ki suniye" },
};

export const CYCLE_HI: Record<number, { naam: string; text: string; karein: string; bachein: string }> = {
  1: { naam: "Nayi shuruaat", text: "Naye kaam aur nayi disha shuru karne ka samay.", karein: "Plan banaiye, pehla kadam uthaiye, naye mauke pakdiye.", bachein: "Purani cheezon me atke rehna." },
  2: { naam: "Sabr aur saath", text: "Dheere progress, partnership aur rishton ka samay.", karein: "Sahyog kijiye, rishte banaiye, intezaar kijiye.", bachein: "Jaldbaazi aur zabardasti." },
  3: { naam: "Khushi aur expression", text: "Creativity, social life aur baat-cheet badhti hai.", karein: "Seekhiye, share kijiye, network banaiye.", bachein: "Faltu kharcha aur bikhri energy." },
  4: { naam: "Mehnat aur neev", text: "Hard work, system aur discipline ka samay.", karein: "Neev majboot kijiye, health aur paisa sambhaliye.", bachein: "Shortcut aur laaparwahi." },
  5: { naam: "Badlaav aur azaadi", text: "Travel, naye mauke aur surprise.", karein: "Naye anubhav lijiye, badlaav apnaiye.", bachein: "Bina soche bade faisle." },
  6: { naam: "Ghar aur zimmedari", text: "Parivaar, rishte aur seva.", karein: "Ghar-parivaar ko time dijiye.", bachein: "Saara bojh akele uthana." },
  7: { naam: "Soch aur seekh", text: "Andar dekhne, padhne aur aaram ka samay.", karein: "Padhai, research, planning, health.", bachein: "Cheezon ko zabardasti karwana." },
  8: { naam: "Paisa aur power", text: "Career, business aur mehnat ka result.", karein: "Bade financial faisle soch-samajh kar lijiye.", bachein: "Lalach aur ahankaar." },
  9: { naam: "Poora karna aur chhodna", text: "Purana khatam karne aur safai ka samay.", karein: "Adhoore kaam poore kijiye, jo kaam ka nahi use chhodiye, daan kijiye.", bachein: "Naya bada kaam shuru karna (agle saal, 1 me kijiye)." },
};

// ---- the guide window --------------------------------------------------------------------------------------------
export type GuideOpen = { id: keyof typeof GUIDE; n?: number | null; work?: string; kind?: "number" | "cycle" | "plain"; extra?: string };
const Ctx = createContext<(g: GuideOpen) => void>(() => {});
export const useGuide = () => useContext(Ctx);

export function GuideProvider({ children }: { children: ReactNode }) {
  const [g, setG] = useState<GuideOpen | null>(null);
  useEffect(() => {
    if (!g) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setG(null); };
    window.addEventListener("keydown", esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", esc); document.body.style.overflow = prev; };
  }, [g]);
  return (
    <Ctx.Provider value={setG}>
      {children}
      {g && createPortal(<GuideWindow g={g} onClose={() => setG(null)} />, document.body)}
    </Ctx.Provider>
  );
}

function GuideWindow({ g, onClose }: { g: GuideOpen; onClose: () => void }) {
  const e = GUIDE[g.id];
  const n = g.n ?? null;
  const kind = g.kind ?? "number";
  const num = n != null && kind === "number" ? NUMBER_HI[n] : null;
  const cyc = n != null && kind === "cycle" ? CYCLE_HI[n] : null;
  const base = n != null ? (n > 9 ? [2, 4, 6][[11, 22, 33].indexOf(n)] ?? n : n) : null;
  return (
    <div className="nm-modal-overlay" onClick={onClose}>
      <div className="nm-modal" role="dialog" aria-modal="true" aria-label={e.title} onClick={(ev) => ev.stopPropagation()}>
        <div className="nm-modal-head">
          {n != null && <b className="nm-num">{n}</b>}
          <div>
            <span className="nm-modal-kicker">Guide</span>
            <h3>{e.title}{n != null ? ` · ${n}` : ""}</h3>
          </div>
          <button type="button" className="nm-modal-close" onClick={onClose} aria-label="Band karein">✕</button>
        </div>
        <div className="nm-modal-body">
          <section><h4>Ye kya hai?</h4><p>{e.what}</p></section>
          {(g.work || e.how) && (
            <section>
              <h4>{g.work ? "Aapka number kaise nikla" : "Kaise nikalta hai"}</h4>
              {g.work && <p className="nm-work">{g.work}</p>}
              {e.how && <p className="muted">{e.how}</p>}
            </section>
          )}
          {num && (
            <section>
              <h4>{n} ka matlab — {num.naam}</h4>
              {base != null && base <= 9 && <p className="muted small">Grah: {PLANET[base]} · Lucky din: {LUCKY[base].days} · Rang: {LUCKY[base].colours}</p>}
              <dl className="nm-dl">
                <dt>Khoobi</dt><dd>{num.gun}</dd>
                <dt>Dhyan dein</dt><dd>{num.dhyan}</dd>
                <dt>Kaam jo suit karte hain</dt><dd>{num.kaam}</dd>
                <dt>Salah</dt><dd>{num.tip}</dd>
              </dl>
            </section>
          )}
          {num && n != null && (
            <section>
              <h4>Aapka affirmation aur plan</h4>
              <PlanBlock n={n} />
            </section>
          )}
          {cyc && (
            <section>
              <h4>{n} — {cyc.naam}</h4>
              <p>{cyc.text}</p>
              <dl className="nm-dl">
                <dt>Kya karein</dt><dd>{cyc.karein}</dd>
                <dt>Kis se bachein</dt><dd>{cyc.bachein}</dd>
              </dl>
            </section>
          )}
          {e.more && e.more.length > 0 && (
            <section>
              <h4>Vistar se</h4>
              <ul className="nm-steps">{e.more.map((m) => <li key={m}>{m}</li>)}</ul>
            </section>
          )}
          {g.extra && <section><p>{g.extra}</p></section>}
          {e.read && <section><h4>Kaise padhein</h4><p>{e.read}</p></section>}
        </div>
      </div>
    </div>
  );
}

/** A small "?" beside a heading: opens the guide window for that section. */
export function Help({ id }: { id: keyof typeof GUIDE; inline?: boolean }) {
  const open = useGuide();
  return (
    <button type="button" className="nm-help" aria-label={`${GUIDE[id].title} kya hai?`} title="Ye kya hai?"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); open({ id, kind: "plain" }); }}>?</button>
  );
}

export const TAB_INTRO: Record<string, string> = {
  core: "Aapke main numbers — janam tithi aur naam se. Sabse pehle Life Path dekhein, wahi sabse zaroori hai. Kisi bhi number ko touch karein, uski guide khulegi.",
  cycles: "Ye saal, ye mahina aur aaj ka din aapke liye kaisa hai. 1 = shuruaat, 9 = poora karna. Number touch karein to matlab khulega.",
  stages: "Zindagi ke bade daur — har daur ka mauka aur sabak.",
  loshu: "Aapki janam tithi 3×3 grid par — kaunse gun strong hain aur kaunse kam. Kisi khane ko touch karein.",
  match: "Apne numbers kisi aur ke numbers se milaiye.",
  market: "Market aur aap: aapke best numbers, aaj ka din, aur kaunse stocks aapki numerology se match karte hain.",
};

const STEPS_KEY = "scanner.numerology.introHidden";
/** First-visit "how to use" box; can be hidden and brought back. */
export function StartGuide() {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(STEPS_KEY) === "1"; } catch { return false; } });
  const set = (v: boolean) => { setHidden(v); try { localStorage.setItem(STEPS_KEY, v ? "1" : "0"); } catch { /* storage blocked */ } };
  if (hidden) return <button type="button" className="nm-guide-show" onClick={() => set(false)}>Ye page kaise use karein?</button>;
  return (
    <section className="nm-start">
      <div className="nm-start-head">
        <b>Ye page kaise use karein</b>
        <button type="button" className="nm-start-close" onClick={() => set(true)} aria-label="Guide chhupaiye">Samajh gaya</button>
      </div>
      <ol>
        <li><b>Neeche bharein</b> — apna poora naam aur janam tithi.</li>
        <li><b>Tab kholein</b> — pehle <i>Core numbers</i>, phir <i>Year · month · day</i>, phir <i>Market</i>.</li>
        <li><b>Kisi bhi number ko touch karein</b> — uski poori guide khulegi: kya hai, aapka number kaise nikla, aur iska matlab.</li>
      </ol>
      <p className="muted small">Saare number 1 se 9 tak hote hain (11, 22, 33 khaas "master" numbers hain). Aap jo likhte ho wo sirf isi device par rehta hai.</p>
    </section>
  );
}

// ---- affirmation & action plan per number (2026-12-16, owner: "1 number wale me ego ki dikkat hoti hai toh hamare
// according kya kare") --------------------------------------------------------------------------------------------
export const PLAN_HI: Record<number, { dikkat: string; affirm: string[]; plan: string[]; trade: string }> = {
  1: { dikkat: "Ego aur zid", affirm: ["Main sunta hoon, seekhta hoon aur sabko saath lekar chalta hoon.", "Meri taaqat meri team ke saath badhti hai.", "Galti maanna meri kamzori nahi, meri himmat hai."],
    plan: ["Roz kam se kam ek insaan ki baat bina toke poori suniye.", "Din me ek baar dil se \"thank you\" ya \"aap sahi ho\" kahiye.", "Bada faisla lene se pehle ek doosri raay zaroor lijiye.", "Har hafte ek kaam kisi aur ko lead karne dijiye."],
    trade: "Apni raay par zid mat kijiye — stop-loss lagaiye, aur market aapke khilaaf jaaye to maan lijiye." },
  2: { dikkat: "Zyada bhavuk hona aur faisle me der", affirm: ["Main shaant hoon aur apne faislon par bharosa karta hoon.", "Meri bhavnaayein meri taaqat hain, kamzori nahi.", "Main apni baat pyaar se par saaf kehta hoon."],
    plan: ["Har faisle ke liye ek time limit rakhiye.", "Roz 10 minute likh kar mann halka kijiye.", "Hafte me ek baar \"na\" kehne ka abhyas kijiye.", "Subah 5 minute shaant baith kar saans par dhyan dijiye."],
    trade: "Plan pehle likhiye, phir trade lijiye — dar ya ummeed me position mat badaliye." },
  3: { dikkat: "Bikhri energy aur faltu kharcha", affirm: ["Main ek waqt par ek kaam poora karta hoon.", "Meri creativity sahi disha me behti hai.", "Main soch-samajh kar kharch karta hoon."],
    plan: ["Subah 3 zaroori kaam likhiye aur pehle unhe poora kijiye.", "Roz ka kharch likhiye.", "Phone aur social media ka time fix kijiye.", "Har hafte ek adhoora kaam poora karke khatam kijiye."],
    trade: "Kam stocks, zyada focus — ek chhoti watchlist rakhiye aur usi par tike rahiye." },
  4: { dikkat: "Rigid hona aur tension lena", affirm: ["Main badlaav ko shaanti se apnata hoon.", "Meri mehnat ka phal sahi samay par milega.", "Main kaam ke saath aaram ko bhi jagah deta hoon."],
    plan: ["Roz 20 minute walk ya exercise kijiye.", "Hafte me ek baar kuch naya try kijiye.", "Kaam ki list me break bhi likhiye.", "\"Perfect\" ki jagah \"poora\" karne ka lakshya rakhiye."],
    trade: "Market badle to apna plan bhi badaliye — purani raay par atke mat rahiye." },
  5: { dikkat: "Jaldbaazi aur zyada risk", affirm: ["Main rukta hoon, sochta hoon, phir karta hoon.", "Azaadi ke saath anushasan meri taaqat hai.", "Main har mauke ko nahi, sahi mauke ko pakadta hoon."],
    plan: ["Bade faisle par 24 ghante ka niyam rakhiye.", "Sone-uthne ka time fix rakhiye.", "Naya kaam tabhi, jab purana poora ho.", "Kharch aur risk ki ek limit tay kijiye."],
    trade: "Overtrading se bachiye — din ke maximum trades aur har trade ka risk pehle tay kijiye." },
  6: { dikkat: "Sabka bojh uthana aur perfectionism", affirm: ["Main doosron ka khayal rakhta hoon, aur apna bhi.", "Har cheez perfect hona zaroori nahi.", "Main madad karta hoon, par sabka bojh nahi uthata."],
    plan: ["Roz 30 minute sirf apne liye rakhiye.", "Doosron ki zimmedari unhe khud lene dijiye.", "Hafte me ek din apne shauk ko dijiye.", "\"Na\" kehna guilt ke bina seekhiye."],
    trade: "Doosron ki tip par trade mat lijiye — apne system par chaliye." },
  7: { dikkat: "Akelapan aur shak", affirm: ["Main logon par bharosa karta hoon aur dil kholkar baat karta hoon.", "Mera gyaan baantne se badhta hai.", "Main shaanti me rehkar bhi sabse juda rehta hoon."],
    plan: ["Hafte me 2 baar dost ya parivaar se miliye.", "Roz 15 minute dhyan ya padhai kijiye.", "Apni soch kam se kam ek insaan se share kijiye.", "Sochne ki time limit rakhiye, phir action lijiye."],
    trade: "Zyada analysis me mauka mat gawaiye — signal mile to plan ke hisaab se action lijiye." },
  8: { dikkat: "Tension, der se result aur kathorta", affirm: ["Main dheeraj se kaam karta hoon; meri safalta pakki hai.", "Paisa mere paas sahi raaste se aata hai.", "Main kaam ke saath parivaar aur sehat ko bhi samay deta hoon."],
    plan: ["1 se 3 saal ki lambi planning likhiye.", "Roz exercise kijiye.", "Hafte me ek din kaam se chhutti lijiye.", "Logon se narmi se baat kijiye."],
    trade: "Lamba sochiye — chhote nuksan se ghabra kar apna system mat todiye." },
  9: { dikkat: "Gussa aur jaldbaazi", affirm: ["Main shaant rehkar sahi faisla leta hoon.", "Mera josh sahi disha me lagta hai.", "Main maaf karta hoon aur aage badhta hoon."],
    plan: ["Gussa aaye to 10 tak giniye, phir boliye.", "Roz exercise ya koi khel kheliye.", "Har mahine kuch daan ya seva kijiye.", "Purani baatein chhodne ka abhyas kijiye."],
    trade: "Loss ke baad revenge trade mat lijiye — us din trading band kar dijiye." },
};
/** 11, 22, 33 use the plan of 2, 4, 6. */
export const planFor = (n: number) => PLAN_HI[n > 9 ? ({ 11: 2, 22: 4, 33: 6 } as Record<number, number>)[n] ?? 9 : n];

export function PlanBlock({ n }: { n: number }) {
  const p = planFor(n);
  return (
    <div className="nm-plan">
      <p><b>Dhyan dene wali baat:</b> {p.dikkat}</p>
      <div className="nm-plan-grid">
        <div>
          <h5>Affirmations (roz subah-shaam boliye)</h5>
          <ul className="nm-affirm">{p.affirm.map((a) => <li key={a}>“{a}”</li>)}</ul>
        </div>
        <div>
          <h5>Roz ka plan</h5>
          <ul className="nm-steps">{p.plan.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      </div>
      <p className="nm-trade"><b>Trading me:</b> {p.trade}</p>
    </div>
  );
}
