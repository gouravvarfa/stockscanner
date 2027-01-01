import { RatioChartsPage } from "./pages/RatioChartsPage";
import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ChartDrawer } from "./chart/ChartDrawer";
import { useChart } from "./chart/ChartContext";
import { ActiveScansPanel } from "./components/ActiveScansPanel";
import { PositionCalc } from "./components/PositionCalc";
import { WhatsNew } from "./components/WhatsNew";
import { OneRedAlerts } from "./components/OneRedAlerts";
import { OneRedLiveProvider } from "./context/OneRedLiveContext";
import { LiveStrategiesProvider } from "./context/LiveStrategiesContext";
import { NAV_ITEMS } from "./components/Sidebar";

/** Menu route -> the page key used by the page-colour styles (hero pages share their hero's name). */
const PAGE_KEY: Record<string, string> = {
  "/": "dash", "/strategies": "backtest", "/cup-breakout": "cup", "/value-buy": "value", "/ratio-charts": "ratio", "/weekly-sectors": "weekly",
  "/heatmap": "heat", "/range-analysis": "range", "/bull-market": "bull", "/top-bottom": "topbottom", "/top-bottom-scanner": "topbottom", "/breakout-15": "b15", "/one-red": "b15", "/live-strategies": "dash", "/option-simulator": "b15", "/futures-charts": "b15", "/gann-time": "gann",
  "/gann-angles": "angle", "/anniversary-dates": "anniv", "/event-days": "events", "/sector-rotation": "rotation", "/usd-inr": "rotation", "/astro-watch": "astro", "/trading-panchang": "astro", "/stocks": "scanner", "/history": "history",
  "/settings": "settings", "/numerology": "astro",
};
import { BottomNav } from "./components/BottomNav";
import { Header } from "./components/Header";
import { Sidebar } from "./components/Sidebar";
import { GFSUniversePage } from "./pages/GFSUniversePage";
import { GannTimePage } from "./pages/GannTimePage";
import { GannAnglesPage } from "./pages/GannAnglesPage";
import { AnniversaryPage } from "./pages/AnniversaryPage";
import { NumerologyPage } from "./pages/NumerologyPage";
import { EventDaysPage } from "./pages/EventDaysPage";
import { TopBottomScannerPage } from "./pages/TopBottomScannerPage";
import { SectorRotationPage } from "./pages/SectorRotationPage";
import { UsdInrPage } from "./pages/UsdInrPage";
import { MarketWeatherPage } from "./pages/MarketWeatherPage";
import { StockScanner } from "./pages/StockScanner";
import { Strategies } from "./pages/Strategies";
import { SystemOneBacktestPage } from "./pages/SystemOneBacktestPage";
import { GFSBacktestPage } from "./pages/GFSBacktestPage";
import { CupBreakoutPage } from "./pages/CupBreakoutPage";
import { Breakout15Page } from "./pages/Breakout15Page";
import { OneRedPage } from "./pages/OneRedPage";
import { LiveStrategiesPage } from "./pages/LiveStrategiesPage";
import { OptionSimulatorPage } from "./pages/OptionSimulatorPage";
import { FuturesChartsPage } from "./pages/FuturesChartsPage";
import { HolidayBanner } from "./components/HolidayBanner";
import { RangeAnalysisPage } from "./pages/RangeAnalysisPage";
import { BullMarketPage } from "./pages/BullMarketPage";
import { WeeklySectorsPage } from "./pages/WeeklySectorsPage";
import { ValueBuyPage } from "./pages/ValueBuyPage";
import { HeatmapPage } from "./pages/HeatmapPage";
import { AstroWatchPage } from "./pages/AstroWatchPage";
import { TradingPanchangPage } from "./pages/TradingPanchangPage";
import { ScanHistoryPage } from "./pages/ScanHistoryPage";
import { Settings } from "./pages/Settings";
import { TopBottomBacktest } from "./pages/TopBottomBacktest";
import { TopBottomErrorBoundary } from "./pages/topBottom/TopBottomErrorBoundary";
import { startAutoConnect } from "./services/angeloneAutoConnect";
import { useAutoUpdate } from "./hooks/useAutoUpdate";

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const chart = useChart();

  // A new deploy reloads the open app by itself (hooks/useAutoUpdate.ts).
  const updating = useAutoUpdate();

  // Wake the backend and reconnect Angel One as soon as the app opens (see angeloneAutoConnect.ts).
  useEffect(() => startAutoConnect(), []);

  // A link with ?chart=SYMBOL (the Weekly Sectors PDF's stock and sector links) opens that chart right here, in the
  // app's own chart drawer, with RSI, volume and Bollinger Bands on; the parameter is then removed from the address.
  const location = useLocation();
  const navigate = useNavigate();
  const { openChart } = chart;
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const symbol = params.get("chart")?.trim();
    if (!symbol) return;
    openChart(symbol.toUpperCase(), {
      strategy: symbol.toUpperCase() === "USDINR" ? "USD/INR" : "Weekly Sectors",
      daily_rsi: null,
      weekly_rsi: null,
      monthly_rsi: null,
      signal_date: null,
      indicators: { rsi: true, volume: true, bollinger: true },
    });
    params.delete("chart");
    const rest = params.toString();
    navigate({ pathname: location.pathname, search: rest ? `?${rest}` : "" }, { replace: true });
  }, [location.pathname, location.search, navigate, openChart]);

  // Page colour (2026-11-23): every page takes its menu colour, washed softly over the page, its header, its input
  // cards and buttons (see "Page tint" in design.css). Pages with their own hero palette override it there.
  useEffect(() => {
    const path = location.pathname.replace(/\/+$/, "") || "/";
    const item = NAV_ITEMS.find((n) => (n.to === "/" ? path === "/" : path === n.to || path.startsWith(n.to + "/")));
    const root = document.documentElement;
    root.dataset.page = PAGE_KEY[item?.to ?? ""] ?? "other";
    root.style.setProperty("--pt", item?.tone ?? "#2563eb");
    root.style.setProperty("--pt-2", item?.tone ?? "#2563eb");
  }, [location.pathname]);

  return (
    <OneRedLiveProvider>
    <LiveStrategiesProvider>
    <div className="app-shell">
      {updating && <div className="update-toast" role="status">Updating to the new version…</div>}
      <WhatsNew hold={updating} />
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="app-main">
        <Header
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
        />
        <main className="app-content">
          <HolidayBanner />
          <Routes>
            <Route path="/" element={<LiveStrategiesPage />} />
            <Route path="/strategies" element={<Strategies />} />
            <Route path="/strategies/system-one" element={<SystemOneBacktestPage />} />
            <Route path="/strategies/gfs" element={<GFSBacktestPage />} />
            <Route path="/strategies/advanced-gfs" element={<GFSBacktestPage variant="advanced" />} />
            <Route path="/strategies/gfs-50" element={<GFSBacktestPage variant="gfs50" />} />
            <Route path="/strategies/gfs/stocks" element={<GFSUniversePage variant="gfs" />} />
            <Route path="/strategies/advanced-gfs/stocks" element={<GFSUniversePage variant="advanced" />} />
            <Route path="/strategies/gfs-50/stocks" element={<GFSUniversePage variant="gfs50" />} />
            <Route path="/cup-breakout" element={<CupBreakoutPage />} />
            <Route path="/gann-time" element={<GannTimePage />} />
            <Route path="/gann-angles" element={<GannAnglesPage />} />
            <Route path="/anniversary-dates" element={<AnniversaryPage />} />
            <Route path="/event-days" element={<EventDaysPage />} />
            <Route path="/top-bottom-scanner" element={<TopBottomScannerPage />} />
            <Route path="/sector-rotation" element={<SectorRotationPage />} />
            <Route path="/usd-inr" element={<UsdInrPage />} />
            <Route path="/top-down" element={<MarketWeatherPage />} />
            <Route path="/market-weather" element={<MarketWeatherPage />} />
            <Route path="/stocks" element={<StockScanner />} />
            <Route path="/breakout-15" element={<Breakout15Page />} />
            <Route path="/one-red" element={<OneRedPage />} />
            <Route path="/live-strategies" element={<Navigate to="/" replace />} />
            <Route path="/option-simulator" element={<OptionSimulatorPage />} />
            <Route path="/futures-charts" element={<FuturesChartsPage />} />
            <Route path="/range-analysis" element={<RangeAnalysisPage />} />
            <Route path="/bull-market" element={<BullMarketPage />} />
            <Route path="/ratio-charts" element={<RatioChartsPage />} />
            <Route path="/weekly-sectors" element={<WeeklySectorsPage />} />
            <Route path="/value-buy" element={<ValueBuyPage />} />
            <Route path="/heatmap" element={<HeatmapPage />} />
            <Route path="/astro-watch" element={<AstroWatchPage />} />
            <Route path="/trading-panchang" element={<TradingPanchangPage />} />
            <Route path="/numerology" element={<NumerologyPage />} />
            <Route path="/history" element={<ScanHistoryPage />} />
            <Route
              path="/top-bottom"
              element={
                <TopBottomErrorBoundary>
                  <TopBottomBacktest />
                </TopBottomErrorBoundary>
              }
            />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </main>
      </div>
      <ChartDrawer state={chart.state} onToggleMaximize={chart.toggleMaximize} onClose={chart.closeChart} />
      <ActiveScansPanel />
      <PositionCalc />
      <BottomNav />
      <OneRedAlerts />
    </div>
    </LiveStrategiesProvider>
    </OneRedLiveProvider>
  );
}
