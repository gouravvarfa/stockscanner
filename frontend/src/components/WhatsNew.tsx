import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";

/**
 * "What's new" announcement (2026-12-17, owner: "kuch new function add kare na ek proffesional pop aana chahiye ki yah
 * add hua hai screen par"; 2026-12-18 restyled after the owner's reference: a themed header with an illustration, a
 * subtitle, feature cards with icon tiles and arrow buttons, a soft wave and a "Got it" button with a tick).
 * When a release is added to the top of RELEASES, every device shows it once in a centred dialog (a bottom sheet on a
 * phone). The header's "What's new" button reopens it any time and carries a dot until the newest release is seen.
 * To announce a new feature: add an entry at the TOP of RELEASES with a new id, a theme that suits the feature and an
 * icon per feature.
 */

export type Icon = "book" | "pdf" | "lotus" | "chart" | "cloud" | "scan" | "cup" | "bell" | "grid" | "spark" | "bolt" | "rotate";
export type Feature = { title: string; text: string; to?: string; tag?: "New" | "Improved" | "Fixed"; icon?: Icon };
export type Theme = "wine" | "ocean" | "forest" | "slate" | "amber";
export type Art = "numerology" | "chart" | "cloud" | "spark" | "power";
export type Release = { id: string; date: string; title: string; subtitle?: string; theme?: Theme; art?: Art; features: Feature[] };

export const RELEASES: Release[] = [
  {
    id: "2027-01-01.2",
    date: "1 Jan 2027",
    title: "Bull Market",
    subtitle: "A new page: is Nifty in a bull market, and which sectors and stocks are?",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "bolt", title: "Bull market meter", text: "Three monthly checks on Nifty 50: at its all-time high, close above the 20-month average, monthly RSI above 60. Each shows pass or fail, with the last 36 months in one strip.", to: "/bull-market" },
      { tag: "New", icon: "scan", title: "Bull phase stocks and sectors", text: "Sectors, indices and liquid stocks on the same three checks today. Strong and Leading sector stocks come first.", to: "/bull-market" },
      { tag: "New", icon: "chart", title: "Every big bull market since 2000", text: "Found from Nifty's monthly RSI: how long each lasted, Nifty's return, each sector's return, how many stocks rose 50% to 1000%, and the top stocks and sectors of each.", to: "/bull-market" },
    ],
  },
  {
    id: "2027-01-01.1",
    date: "1 Jan 2027",
    title: "Range Analysis for all stocks",
    subtitle: "See which stocks move most this month, and which did best in any month.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "This month", text: "Below the range sheet, a list of every liquid NSE stock ranked by this month's gain or range move, next to how that month usually goes for the stock.", to: "/range-analysis" },
      { tag: "New", icon: "scan", title: "Month backtest", text: "Pick one month, or two or three together (e.g. Jan + Feb + Mar), and a year range. The stocks that did best in those months, year after year, come first, with each recent year's move.", to: "/range-analysis" },
      { tag: "New", icon: "grid", title: "Strong sectors on top", text: "Stocks of a strong sector or a Leading sector are tagged and shown first. You can also keep only those stocks, or only F&O stocks.", to: "/range-analysis" },
    ],
  },
  {
    id: "2026-12-30.3",
    date: "30 Dec 2026",
    title: "Advanced Top Bottom",
    subtitle: "The Top Bottom backtest on Heikin Ashi candles.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Advanced Top Bottom", text: "On the Top Bottom page, pick Advanced Top Bottom. It runs the same stop-and-reverse system, with tops, bottoms and trades taken from the Heikin Ashi close line. The chart shows Heikin Ashi candles without wicks under that MA 1 line.", to: "/top-bottom" },
    ],
  },
  {
    id: "2026-12-30.1",
    date: "30 Dec 2026",
    title: "Candles stay in view",
    subtitle: "Charts fit the price again after you zoom or reset.",
    theme: "slate",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "chart", title: "Reset and zoom fit the candles", text: "After a drag on the price axis, candles could slide out of view. The reset button, + and - now fit the price to the candles again.", to: "/futures-charts" },
    ],
  },
  {
    id: "2026-12-29.2",
    date: "29 Dec 2026",
    title: "Yesterday's One Red stays New red",
    subtitle: "The red candle to buy above today is in New red, not Waiting.",
    theme: "ocean",
    art: "power",
    features: [
      { tag: "Fixed", icon: "scan", title: "Last session's red stays New red all day", text: "In market hours a red candle of the last session (like Laurus Labs on 28 Dec) now stays under New red: it is the one to buy above today. It moves to Waiting after today's close, when today's red candles are the newest.", to: "/one-red" },
      { tag: "Fixed", icon: "chart", title: "Today's candle on the daily chart", text: "A daily chart opened while the server was restarting showed only the live part of today's candle (open = high). It now asks again a few seconds later.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-29.1",
    date: "29 Dec 2026",
    title: "One Red the same evening",
    subtitle: "A red candle after a rally is in the list the day it forms, not the next morning.",
    theme: "ocean",
    art: "power",
    features: [
      { tag: "Fixed", icon: "bell", title: "Live from 9:15, however early you open the app", text: "An app opened before 9:15 kept the live One Red list and entry alerts off all day, and Live Strategies, the Heatmap and the Option Simulator too. They now go live by themselves when the market opens.", to: "/one-red" },
      { tag: "Fixed", icon: "scan", title: "The day's One Reds stay after the close", text: "After 3:30 the list keeps the day's new red candles from Angel One's close until the evening update comes in. It came at 5 AM on 29 Dec, which is why Laurus Labs was missing; a slow server start no longer leaves the list empty either.", to: "/one-red" },
      { tag: "Improved", icon: "bolt", title: "Popups off, list still live", text: "Switching off Live entry alerts now stops only the popups: on the One Red page the list still updates live.", to: "/one-red" },
      { tag: "Improved", icon: "rotate", title: "Evening update starts earlier", text: "GitHub has been starting the evening job 5-10 hours late, so it now also starts earlier in the day and waits for NSE's file of the day.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-28.2",
    date: "28 Dec 2026",
    title: "Futures Charts fixes",
    subtitle: "True volume bars and a tidy chart strip on iPad.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "chart", title: "Volume bars look right", text: "Futures volume is now in shares on every bar (Angel One sends past futures candles in lots, the live feed in shares), and a live 15 min or 1 hour candle no longer gets the whole day's volume when a chart opens mid-day. The main chart's live volume is fixed too.", to: "/futures-charts" },
      { tag: "Fixed", icon: "grid", title: "Chart strip fits on iPad", text: "In a narrow chart the zoom buttons no longer run into the next chart: the company name hides and the strip wraps when it needs to.", to: "/futures-charts" },
    ],
  },
  {
    id: "2026-12-28.1",
    date: "28 Dec 2026",
    title: "Futures Charts",
    subtitle: "Several stock futures side by side, live, each with its own timeframe.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "grid", title: "2, 3, 4 or 6 futures at once", text: "A new Futures Charts page, like the D · W · M screen: each chart holds one stock's futures (front month). Tap a stock's name in a chart to change it; your picks stay.", to: "/futures-charts" },
      { tag: "New", icon: "chart", title: "Live, any timeframe", text: "Each chart has its own timeframe menu, or set all of them at once to 5 min, 15 min, 1 hour or daily. 15 min, 1 hour and daily candles move live; Full screen covers the page.", to: "/futures-charts" },
      { tag: "Improved", icon: "bolt", title: "Index futures too", text: "Nifty, Bank Nifty, Fin Nifty and Midcap Select futures are in the same list as the F&O stocks, with about 2 years of daily history.", to: "/futures-charts" },
    ],
  },
  {
    id: "2026-12-24.5",
    date: "24 Dec 2026",
    title: "Commodities in Trading Panchang",
    subtitle: "Test Gold, Silver, Crude Oil and other MCX commodities by nakshatra and tithi.",
    theme: "forest",
    art: "spark",
    features: [
      { tag: "New", icon: "lotus", title: "Commodities tab in the search", text: "Trading Panchang's test search has a Commodities tab: Gold, Gold Mini, Silver, Silver Mini, Crude Oil, Natural Gas, Copper, Zinc, Aluminium and Lead from MCX." },
      { tag: "New", icon: "chart", title: "One continuous chart", text: "Each candle comes from the nearest live MCX future, so the 15 min, 1 hour and daily charts run without a break at expiry. History is about a year, the life of the live contracts." },
    ],
  },
  {
    id: "2026-12-24.4",
    date: "24 Dec 2026",
    title: "Defence and Healthcare on the Heatmap",
    subtitle: "Sectors without an Angel One index now get their RSI from NSE's own index files.",
    theme: "forest",
    art: "power",
    features: [
      { tag: "Fixed", icon: "grid", title: "Strong sectors match everywhere", text: "Defence, Healthcare, Oil & Gas and Consumer Durables now show their RSI and verdict on the Heatmap, so the STRONG group matches the strong-sector list." },
      { tag: "Improved", icon: "chart", title: "Power gets a verdict", text: "Power is judged on the equal-weight line of its stocks. Capital Market and Chemicals still show N/A: their index history has gaps or is under 3 years." },
    ],
  },
  {
    id: "2026-12-24.3",
    date: "24 Dec 2026",
    title: "Every rally is back",
    subtitle: "One Red's rally list keeps all rallies; charts open from Who moved the Nifty.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "rotate", title: "All rallies stay listed", text: "A rally whose candle turns red today stays in Rallies to watch with a \"Red today\" tag (it shows under New red too). Rallies are never hidden as choppy." },
      { tag: "New", icon: "chart", title: "Charts from the Nifty movers", text: "On Top Down Approach, tap any stock in Who moved the Nifty to open its chart, or Nifty chart for the index." },
      { tag: "Fixed", icon: "grid", title: "Tidy Trend filter", text: "The Trend filter buttons no longer overlap." },
    ],
  },
  {
    id: "2026-12-24.2",
    date: "24 Dec 2026",
    title: "Who moved the Nifty",
    subtitle: "On Top Down Approach: the stocks that pulled the Nifty up and dragged it down, in points.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Pulled up / dragged down", text: "Top Down Approach, under India: the top stocks that moved the index today with their Nifty points, day % and weight." },
      { tag: "New", icon: "bolt", title: "Live and past days", text: "In market hours it follows live prices every 2 seconds. Tap an earlier day to see who moved the Nifty that day." },
      { tag: "New", icon: "grid", title: "Sector in one line", text: "A one-line summary says which sector moved the Nifty most, for example Financial Services −42 points." },
      { tag: "Fixed", icon: "rotate", title: "1m and 5m charts open again", text: "The 1-minute and 5-minute charts no longer fail with an Angel One error." },
    ],
  },
  {
    id: "2026-12-24.1",
    date: "24 Dec 2026",
    title: "New 10★ in One Red: Fresh trend",
    subtitle: "Picked from a backtest of 40,000 One Red setups, 2021-2026.",
    theme: "forest",
    art: "spark",
    features: [
      { tag: "New", icon: "spark", title: "10★ Fresh trend", text: "ADX under 20 (the trend is just starting) and the rally came on 1.5x volume or more. In the backtest these made +0.33 R a trade against +0.01 R for all One Reds, and stayed flat or better in every year." },
      { tag: "New", icon: "bolt", title: "The 10★ way on the card", text: "Buy on a close above the red high, exit after a close below the 10 EMA, stop at the red low. The card shows today's 10 EMA." },
      { tag: "Improved", icon: "chart", title: "All-time high stays", text: "Rallies above the all-time high now show as \"All-time high\". 7★, support marks and everything else stay as before." },
      { tag: "New", icon: "scan", title: "Backtest the 10★ way", text: "One Red → Backtest a stock has two new options: (f) entry on a close above the red high, (g) exit after a close below the 10 EMA." },
    ],
  },
  {
    id: "2026-12-23.17",
    date: "23 Dec 2026",
    title: "Only choppy stocks hidden",
    subtitle: "Every One Red as before, without the choppy ones.",
    theme: "forest",
    art: "spark",
    features: [
      { tag: "Fixed", icon: "scan", title: "6% rallies are back", text: "All One Red setups show again, 6% rallies included. Only choppy ones are left out: no new 6-month high and price below the 200-day average (like VBL). A 10%+ rally always shows." },
    ],
  },
  {
    id: "2026-12-23.16",
    date: "23 Dec 2026",
    title: "One Red with stars",
    subtitle: "Only rallies in a real uptrend; breakouts get stars.",
    theme: "forest",
    art: "spark",
    features: [
      { tag: "New", icon: "spark", title: "10★ All-time high", text: "The rally closed above the stock's all-time high. These come first." },
      { tag: "New", icon: "chart", title: "7★ Early trend", text: "The stock moved sideways in a tight base for about 3 months, then the rally broke above it (like Laurus Labs in April-May)." },
      { tag: "New", icon: "bolt", title: "★ RSI 40 + 20 MA support", text: "A red candle at RSI 40 support on the 20-day average after a short bounce of 2 greens also counts (like Polycab in Nov 2024)." },
      { tag: "New", icon: "cup", title: "Support marks on each card", text: "The box on each card marks RSI 40 support, After breakout, RSI 60 support and At 20 MA. More marks = a better setup, and those come first." },
      { tag: "Improved", icon: "scan", title: "Sideways stocks hidden", text: "Rallies inside a sideways or falling stock (like VBL) no longer show or send alerts. Filters → Trend → Also sideways brings them back." },
    ],
  },
  {
    id: "2026-12-23.14",
    date: "23 Dec 2026",
    title: "Tidier D · W · M charts",
    subtitle: "The three-chart buttons no longer cover the prices.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "grid", title: "Buttons in their own strip", text: "Each chart's name, timeframe menu and zoom +, −, Recent ⟲, Fit ⤢ sit in a strip above the chart, so on iPad and MacBook nothing covers the prices or the RSI." },
    ],
  },
  {
    id: "2026-12-23.12",
    date: "23 Dec 2026",
    title: "Astro lines only in Panchang",
    subtitle: "Stock charts are back to plain - astro lines stay on the Panchang page.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "chart", title: "Plain charts again", text: "Eclipse, Purnima and retrograde lines no longer show on the charts you open from Live Strategies, One Red and the other pages. They are only on Trading Panchang → Nakshatra test." },
      { tag: "Improved", icon: "lotus", title: "Exact times", text: "Purnima, Amavasya, sign changes and retrogrades carry their IST time (Purnima 24 Dec, 06:58), so on 15 min the line sits on the right candle." },
    ],
  },
  {
    id: "2026-12-23.11",
    date: "23 Dec 2026",
    title: "Nakshatra test with its chart",
    subtitle: "Search any stock, F&O stock or index - its astro chart opens right in the tab.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "scan", title: "Search list", text: "Type in Nakshatra test: indices, F&O stocks and every NSE stock come up by symbol or name, with All / Indices / F&O / Cash stocks tabs." },
      { tag: "New", icon: "chart", title: "Chart in the tab", text: "A clean chart like Gann Square - the stock's name and last price on top, only candles and astro lines, no RSI or volume. 15 min to start, with 1 hour and Daily; live ticks move the last candle in market hours, and dates still ahead sit on the time axis." },
      { tag: "Improved", icon: "spark", title: "Cleaner lines", text: "Zoomed out, only the big events show (eclipses, retrograde / direct, Jupiter, Saturn and Rahu sign changes); zoom in for all. Labels sit at the bottom, clear of the prices." },
    ],
  },
  {
    id: "2026-12-23.6",
    date: "23 Dec 2026",
    title: "Panchang in tabs, astro lines on the chart",
    subtitle: "Each Panchang section in its own tab with what it tells you, and TradingView-style transit lines.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "Improved", icon: "grid", title: "Tabs", text: "Today, Market hours, Kundali, Big days, Nakshatra test and Guide - each with a short box on top saying what it tells you, in English or हिंदी." },
      { tag: "New", icon: "lotus", title: "Tap a nakshatra", text: "In Nakshatra test, tap any nakshatra: its lord, nature (fixed, quick, sharp ...), deity and what it means in the market, plus what the data says." },
      { tag: "New", icon: "chart", title: "Astro lines on the chart", text: "Astro events are now full-height lines with a label, like TradingView. Events still ahead show to the right of the last candle, dashed and dated." },
    ],
  },
  {
    id: "2026-12-23.5",
    date: "23 Dec 2026",
    title: "Vedic tools for traders",
    subtitle: "Astro events on the chart, a daily Trade today? check and any stock by nakshatra.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "chart", title: "Astro events on the chart", text: "On the Panchang page press 📈 Chart with astro events next to Test: eclipses (Grahan), Amavasya / Purnima, planets changing sign (→) and turning retrograde (R) or direct (D), marked above the candles. See what a stock did on those days." },
      { tag: "New", icon: "lotus", title: "Trade today?", text: "On the Panchang page, with your birth details: where today's Moon is from your Moon. 8th house (Chandrashtama) says sit out, 2nd and 12th say trade small, plus the next 7 days." },
      { tag: "New", icon: "grid", title: "Any stock by nakshatra", text: "Type a symbol under Nifty by nakshatra to run the same test on that stock: how often it rose under each nakshatra and tithi, and how big its moves were." },
    ],
  },
  {
    id: "2026-12-23.3",
    date: "23 Dec 2026",
    title: "Quiet alerts",
    subtitle: "Alert popups no longer ring.",
    theme: "forest",
    art: "power",
    features: [
      { tag: "Improved", icon: "bell", title: "No ring", text: "One Red and Live Strategies alerts still pop up and close after 10 seconds, but without the ding sound, and the desktop notification is silent too." },
    ],
  },
  {
    id: "2026-12-23.1",
    date: "23 Dec 2026",
    title: "Heatmap: F&O apart",
    subtitle: "All / F&O / Equity tabs on the Heatmap.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "grid", title: "Futures stocks apart", text: "Pick F&O to see only futures stocks in every sector, Equity for cash-only stocks, or All. Sectors with no stock in the pick are hidden." },
    ],
  },
  {
    id: "2026-12-22.14",
    date: "22 Dec 2026",
    title: "A steadier, cleaner chart",
    subtitle: "No more drift after a swipe, and a more professional look.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "bolt", title: "No shake after a swipe", text: "Moving the chart up, down or sideways stops the moment you lift your finger - no more drifting or shaking. Drawings and the Long/Short box stay locked to the candles." },
      { tag: "Improved", icon: "chart", title: "Professional look", text: "Teal and red candles, a dashed crosshair with dark price and time labels, and a thin border on the price and time scales." },
      { tag: "Improved", icon: "chart", title: "True RSI and Bollinger lines", text: "RSI and the Bollinger bands are drawn point to point, so they no longer swing past the real values." },
      { tag: "Improved", icon: "grid", title: "No empty volume", text: "Charts with no volume at all, such as USD/INR and sector indices, no longer show an empty Vol 0 pane." },
      { tag: "Improved", icon: "spark", title: "Less clutter", text: "The ✎ Draw button is gone - use the + on the price scale to draw lines and channels." },
    ],
  },
  {
    id: "2026-12-22.13",
    date: "22 Dec 2026",
    title: "Leaders as cards",
    subtitle: "Top Down leaders now show in boxes, like Cup, with F&O apart.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Improved", icon: "grid", title: "Cards like Cup", text: "Each leader is a box: RS rating, daily / weekly / monthly RSI, how far off its high, 3 and 12 month gain, and the six checks. Tap a box for its chart." },
      { tag: "Fixed", icon: "bolt", title: "Value Buy not empty", text: "On days when no sector is Strong or at its 40 support, Value Buy now lists every stock that passes, from any sector, instead of showing nothing." },
      { tag: "New", icon: "scan", title: "F&O apart", text: "All / F&O / Equity tabs above the leaders show futures stocks separately. F&O stocks carry an F&O tag." },
    ],
  },
  {
    id: "2026-12-22.10",
    date: "22 Dec 2026",
    title: "Draw on the chart",
    subtitle: "Horizontal line, trend line and trend channel - like TradingView.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "+ on the price scale", text: "Move over the chart: a + appears on the price scale. Tap it for a horizontal line at that price, a trend line or a trend channel." },
      { tag: "New", icon: "spark", title: "Round handles", text: "A horizontal line has a handle in the middle, a trend line on both ends, a channel on all four corners. Drag a handle, or the line itself, to move it." },
      { tag: "New", icon: "bolt", title: "Colours and delete", text: "Tap a drawing to pick its colour or 🗑 Delete it. Drawings are saved for each stock on this device." },
    ],
  },
  {
    id: "2026-12-22.9",
    date: "22 Dec 2026",
    title: "Every MP and Gujarat district, and a free card",
    subtitle: "Search your city or birth place in the Panchang.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "lotus", title: "All districts of MP and Gujarat", text: "52 Madhya Pradesh and 30 Gujarat district towns, with Dahod, Jhabua and Petlawad, for exact timings and your kundali.", to: "/trading-panchang" },
      { tag: "Improved", icon: "chart", title: "Move the position card anywhere", text: "Hold ⠿ on the card's title and drag it anywhere on the screen, even outside the chart." },
      { tag: "New", icon: "spark", title: "Search a place", text: "Type a few letters in City or Birth place (e.g. \"dah\" for Dahod) and pick it from the list.", to: "/trading-panchang" },
    ],
  },
  {
    id: "2026-12-22.7",
    date: "22 Dec 2026",
    title: "Position card you can move",
    subtitle: "Drag the card anywhere on the chart, and more birth places in the Panchang.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Improved", icon: "chart", title: "Drag the card", text: "Hold the ⠿ title bar of the position card and move it anywhere on the chart. It stays clear of the legend and price scale." },
      { tag: "Improved", icon: "bolt", title: "What intraday changes", text: "The card shows the money intraday blocks against delivery, and the most shares your capital allows in each." },
      { tag: "New", icon: "lotus", title: "Dahod, Jhabua and Petlawad", text: "Added as birth places and Panchang cities.", to: "/trading-panchang" },
    ],
  },
  {
    id: "2026-12-22.6",
    date: "22 Dec 2026",
    title: "Position tool: futures, equity and real margin",
    subtitle: "Lots and shares side by side, with what you need to buy and Angel One's real margin.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Futures and equity together", text: "For F&O stocks the card shows futures lots and equity shares side by side - profit at target, loss at stop and P&L now." },
      { tag: "New", icon: "bolt", title: "Delivery or intraday, real margin", text: "Pick Delivery or Intraday for equity. Margin per share and per lot comes from Angel One's margin calculator, so more shares fit intraday." },
      { tag: "New", icon: "spark", title: "Clear to-do and delete", text: "The card says exactly what to buy or sell (e.g. Buy 425 qty at 1,833 = ₹7.79 L). Grips sit on the box corners and 🗑 Delete is next to ⚙." },
      { tag: "Fixed", icon: "grid", title: "Pinch zooms the chart only", text: "Two fingers on the chart now zoom the chart, not the whole website." },
    ],
  },
  {
    id: "2026-12-22.5",
    date: "22 Dec 2026",
    title: "Long / Short tool works by touch",
    subtitle: "Drag it on iPad and phone, and see today's close on Live Strategies.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "chart", title: "Drag by touch", text: "The round grips on Target, Entry and Stop move each line; drag inside the box to move it all; the blue dot on the right makes it wider." },
      { tag: "Improved", icon: "spark", title: "Smaller, cleaner card", text: "The numbers in the position card are smaller, and – folds it to one line." },
      { tag: "Fixed", icon: "bolt", title: "Today's close on Live Strategies", text: "After 3:30 the lists keep today's closing prices instead of going back to yesterday's.", to: "/" },
    ],
  },
  {
    id: "2026-12-22.4",
    date: "22 Dec 2026",
    title: "Long and Short tool on every chart",
    subtitle: "Mark a trade on the chart and see your lots at once.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Long / Short box", text: "Tap ▲ Long or ▼ Short above the chart, then click the entry. Green target and red stop zones like TradingView - drag the edges to move entry, SL and target." },
      { tag: "New", icon: "bolt", title: "Lots worked out for you", text: "Lots = capital x risk % ÷ (risk per share x futures lot). The futures lot size comes from Angel One; stocks without a future are sized in shares." },
      { tag: "New", icon: "spark", title: "Your capital, risk and lot", text: "Set capital in ⚙, pick 0.5 / 1 / 1.5 / 2% or type any risk, and use a manual lot size if you want. Saved on this device." },
    ],
  },
  {
    id: "2026-12-22.3",
    date: "22 Dec 2026",
    title: "Heatmap and sectors stay up to date",
    subtitle: "Every evening's update now always reaches your device.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Fixed", icon: "grid", title: "No more stuck sectors", text: "An old report saved on this device could hide the evening update (e.g. Laurus Labs missing from Pharma). The newest market day now always wins.", to: "/heatmap" },
    ],
  },
  {
    id: "2026-12-22.2",
    date: "22 Dec 2026",
    title: "Your Kundali in the Panchang",
    subtitle: "Lagna, dasha, Ashtakavarga, transits, big days and Nifty by nakshatra.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "lotus", title: "Your Kundali", text: "Add birth place too: Lagna, Rashi (D1) and Navamsa (D9) charts, planet strength and the running Vimshottari dasha.", to: "/trading-panchang" },
      { tag: "New", icon: "grid", title: "Transits and Ashtakavarga", text: "Today's planets through your houses (2, 5, 11 help; 8, 12 care) with their bindus and a transit strength.", to: "/trading-panchang" },
      { tag: "New", icon: "bell", title: "Big days ahead", text: "Eclipses, Amavasya, Purnima, retrograde turns and sign changes for the next 90 days.", to: "/trading-panchang" },
      { tag: "New", icon: "chart", title: "Nifty by nakshatra and tithi", text: "How often Nifty closed up and its average move in each nakshatra and tithi since 2020.", to: "/trading-panchang" },
      { tag: "New", icon: "spark", title: "Cities, muhurats and sectors", text: "Pick your city for exact timings, Brahma muhurta to Dur muhurta, and which sectors today's strong planets favour.", to: "/trading-panchang" },
    ],
  },
  {
    id: "2026-12-22.1",
    date: "22 Dec 2026",
    title: "Panchang: live Now line",
    subtitle: "See where you are in the session, as the market moves.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "bolt", title: "Now line", text: "An orange line on Market hours shows the time right now and moves every 30 seconds.", to: "/trading-panchang" },
      { tag: "New", icon: "chart", title: "Current stretch", text: "The bar you are in right now is outlined, so its score is easy to see.", to: "/trading-panchang" },
      { tag: "Fixed", icon: "spark", title: "Panchang loads reliably", text: "If the server is waking up the page retries, with a Retry button if needed.", to: "/trading-panchang" },
    ],
  },
  {
    id: "2026-12-21.18",
    date: "21 Dec 2026",
    title: "Advanced Panchang",
    subtitle: "Exact times from the Swiss Ephemeris, the planets and Choghadiya.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "book", title: "Exact end times", text: "Tithi, Nakshatra, Yoga and Karana with the time each one ends, from the Swiss Ephemeris.", to: "/trading-panchang" },
      { tag: "New", icon: "lotus", title: "Planets table", text: "Every planet's rashi, degree, nakshatra and pada, with R for retrograde.", to: "/trading-panchang" },
      { tag: "New", icon: "chart", title: "Choghadiya", text: "The 8 day and 8 night parts, good or avoid, with market hours marked.", to: "/trading-panchang" },
    ],
  },
  {
    id: "2026-12-21.17",
    date: "21 Dec 2026",
    title: "Panchang: Hora, Tithi and a Nifty test",
    subtitle: "More of the panchang, and an honest check against Nifty.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "lotus", title: "Hora in market hours", text: "The ruling planet of each hour from 9:15 to 3:30, with what it is said to favour.", to: "/trading-panchang" },
      { tag: "New", icon: "book", title: "Tithi and Yoga", text: "Today's tithi (Shukla or Krishna) and yoga in Key times.", to: "/trading-panchang" },
      { tag: "New", icon: "chart", title: "Nifty backtest", text: "Every trading day since Oct 2020 by its score: how often Nifty closed up and the average move.", to: "/trading-panchang" },
    ],
  },
  {
    id: "2026-12-21.16",
    date: "21 Dec 2026",
    title: "Trading Panchang",
    subtitle: "The day's sky, a market-day score and the hours to trade or avoid.",
    theme: "forest",
    art: "numerology",
    features: [
      { tag: "New", icon: "lotus", title: "Sky and score", text: "Where the Moon and planets are today, and a score out of 100 - personal once you add your birth Moon and nakshatra.", to: "/trading-panchang" },
      { tag: "New", icon: "bell", title: "Key times", text: "Best window of the session, Rahu Kaal, Yamaganda, Gulika, Abhijit, sunrise and when the Moon changes nakshatra (Mumbai times).", to: "/trading-panchang" },
      { tag: "New", icon: "chart", title: "Market hours", text: "9:15 to 3:30 cut into stretches, each with its score.", to: "/trading-panchang" },
    ],
  },
  {
    id: "2026-12-21.15",
    date: "21 Dec 2026",
    title: "Stock cards and strategy logos",
    subtitle: "Live Strategies, One Red and Value Buy now show stocks as cards, like Cup.",
    theme: "forest",
    art: "spark",
    features: [
      { tag: "New", icon: "grid", title: "Stock cards", text: "Logo, F&O tag, status, price and RSI on one card on Live Strategies, One Red and Value Buy. All / F&O / Equity tabs on each.", to: "/" },
      { tag: "New", icon: "chart", title: "Strategy logos", text: "Strategy One, GFS, Advanced GFS, 50 GFS, PRD and NRD each have their own colour logo; the boxes show the count at a glance.", to: "/" },
      { tag: "Improved", icon: "grid", title: "One Red filters", text: "Sectors, rally, green candles and group sit in tidy boxes at the bottom.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-21.14",
    date: "21 Dec 2026",
    title: "Sector charts on Live Strategies",
    subtitle: "Tap a strong or leading sector to open its chart.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Sector chips open charts", text: "PSU Bank, Pharma, FMCG and the others open their index chart; sectors with no index on Angel One open on TradingView.", to: "/" },
      { tag: "Improved", icon: "grid", title: "Lists under the results", text: "New today, Close to it and Dropped today now sit below the strategy table.", to: "/" },
    ],
  },
  {
    id: "2026-12-21.13",
    date: "21 Dec 2026",
    title: "Cup and Value Buy: F&O apart",
    subtitle: "All / F&O / Equity tabs, the same as One Red.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "grid", title: "F&O tab on Cup", text: "Cup breakout stocks split into F&O and Equity, with counts.", to: "/cup" },
      { tag: "New", icon: "grid", title: "F&O tab on Value Buy", text: "Value Buy and its support-zone lists split into F&O and Equity.", to: "/value-buy" },
    ],
  },
  {
    id: "2026-12-21.12",
    date: "21 Dec 2026",
    title: "One Red forming today, live",
    subtitle: "Angel One shows today's red candles in market hours - no waiting for the evening list.",
    theme: "forest",
    art: "power",
    features: [
      { tag: "New", icon: "spark", title: "Forming today", text: "Rally stocks of strong and leading sectors that are trading red right now, with entry above today's high, stop at today's low and risk %.", to: "/one-red" },
      { tag: "Improved", icon: "grid", title: "Holds after 3:30", text: "After the close the box shows today's One Red candles; the evening NSE list then confirms them.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-21.11",
    date: "21 Dec 2026",
    title: "Heatmap stays where the market closed",
    subtitle: "No more updating on its own - live in market hours, then it holds the close.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Improved", icon: "grid", title: "Holds the close", text: "After 3:30 the Heatmap keeps the last live colours - even after a reload - until the evening end-of-day file brings the official close.", to: "/heatmap" },
      { tag: "Improved", icon: "spark", title: "No automatic re-runs", text: "Sectors update from the evening end-of-day file only; Refresh still runs it whenever you want.", to: "/heatmap" },
    ],
  },
  {
    id: "2026-12-21.10",
    date: "21 Dec 2026",
    title: "Minor GFS charts: D · 1H · 15m",
    subtitle: "Minor GFS and Minor Advanced GFS now open on the three timeframes their rules read, side by side.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "Improved", icon: "chart", title: "Daily, hourly and 15-minute together", text: "Open chart on a Minor GFS or Minor Advanced GFS alert, or a row in its table, opens the full-page view with daily, 1-hour and 15-minute charts and the RSI under each. Single chart goes back to one chart.", to: "/?minor=Minor%20GFS#minor" },
      { tag: "Improved", icon: "spark", title: "Option Simulator start page", text: "Leaving the full screen shows a start page: your account, NIFTY / BANKNIFTY / stock to jump straight into, and how it works.", to: "/option-simulator" },
    ],
  },
  {
    id: "2026-12-21.9",
    date: "21 Dec 2026",
    title: "Option chain from SAHI",
    subtitle: "Every strike with exact OI change, IV and delta — on a full-screen, compact option chain.",
    theme: "slate",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Every strike, exact OI change", text: "The chain now takes SAHI's data every 3 seconds: OI against yesterday's OI, IV and delta for every strike, including far strikes. Prices still move tick by tick.", to: "/option-simulator" },
      { tag: "Improved", icon: "grid", title: "A full-screen trading screen", text: "The simulator covers the whole screen, like the D · W · M chart: a compact chain on the left; account, payoff, positions and orders on the right. ← leaves full screen and stays on the page, with an Enter button to go back in.", to: "/option-simulator" },
      { tag: "Improved", icon: "spark", title: "Better on phones", text: "On a phone the chain shows OI and LTP each side, the order ticket opens along the bottom, and alerts come one at a time with a Clear all.", to: "/option-simulator" },
      { tag: "New", icon: "spark", title: "Chain after market hours", text: "When the market is closed the chain shows the last prices, OI and IV instead of staying empty.", to: "/option-simulator" },
      { tag: "Improved", icon: "bell", title: "New alert sound", text: "Popups now ring a soft two-note electric-piano ding.", to: "/" },
    ],
  },
  {
    id: "2026-12-21.6",
    date: "21 Dec 2026",
    title: "Option Simulator: payoff and full chain",
    subtitle: "See what your option position makes or loses at every price — live, as the market moves.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Payoff chart", text: "The P&L of your positions across the underlying's price: on expiry (green and red) and today (dashed), with the live price and breakevens marked. Point at the chart to read any price.", to: "/option-simulator" },
      { tag: "New", icon: "grid", title: "Max profit, max loss, POP", text: "Margin, open P&L, max profit and loss (or Unlimited), risk to reward, chance of profit, net credit or debit and breakevens, above the chart.", to: "/option-simulator" },
      { tag: "Improved", icon: "spark", title: "Whole chain with OI, IV and delta", text: "Every strike with OI, OI change, volume, IV, delta and LTP; PCR, max pain and ATM IV on top; expiries as tabs with days left.", to: "/option-simulator" },
      { tag: "Improved", icon: "bell", title: "A clearer alert sound", text: "Popups now ring a soft three-note bell.", to: "/" },
    ],
  },
  {
    id: "2026-12-21.5",
    date: "21 Dec 2026",
    title: "Option Simulator",
    subtitle: "Practise option trading at live prices — NIFTY, BANKNIFTY and stock options, with money that isn't real.",
    theme: "slate",
    art: "power",
    features: [
      { tag: "New", icon: "chart", title: "Live option chain", text: "Calls and puts around the at-the-money strike with live prices and day change; in-the-money strikes are shaded. Pick NIFTY, BANKNIFTY or any F&O stock and the expiry.", to: "/option-simulator" },
      { tag: "New", icon: "bolt", title: "Buy or write, with stop loss and target", text: "B and S in the chain open an order: lots, stop loss and target on the premium. Orders fill at the live price; a stop loss or target exits on its own.", to: "/option-simulator" },
      { tag: "New", icon: "grid", title: "Positions, P&L and margin", text: "Average price, live P&L, booked P&L, margin used and funds available on ₹10 lakh of practice capital (change it with Reset). Everything stays on this device.", to: "/option-simulator" },
    ],
  },
  {
    id: "2026-12-21.4",
    date: "21 Dec 2026",
    title: "Minor GFS, live",
    subtitle: "GFS on the intraday charts: daily and hourly RSI above 60 with the 15-minute RSI pulling back — its own section under Live Strategies.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "New", icon: "bolt", title: "Minor GFS", text: "Daily RSI above 60, hourly RSI above 60 and the 15-minute RSI between 38 and 45 — for stocks of strong and leading sectors, worked out from the live price.", to: "/?minor=Minor%20GFS#minor" },
      { tag: "New", icon: "spark", title: "Minor Advanced GFS", text: "The same daily and hourly strength with the 15-minute RSI between 58 and 65, in its own tab.", to: "/?minor=Minor%20Advanced%20GFS#minor" },
      { tag: "New", icon: "bell", title: "Alerts too", text: "A stock that comes into Minor GFS pops up on any page with its daily, hourly and 15-minute RSI, and opens on the 15-minute chart. Once a day per stock; it closes by itself after 10 seconds.", to: "/?minor=Minor%20GFS#minor" },
    ],
  },
  {
    id: "2026-12-21.3",
    date: "21 Dec 2026",
    title: "Live Strategies",
    subtitle: "Strategy One, GFS, Advanced GFS and 50 GFS now move with the live price — for stocks of strong and leading sectors, each in its own tab.",
    theme: "forest",
    art: "spark",
    features: [
      { tag: "New", icon: "bolt", title: "Live RSI, no scan", text: "Daily, weekly and monthly RSI are worked out from the live price as the market moves — the same numbers the scanner gives, with nothing to run and nothing slowing down.", to: "/" },
      { tag: "New", icon: "grid", title: "A tab for every strategy", text: "Strategy One, GFS, Advanced GFS, 50 GFS, PRD and NRD each have their own tab. Every stock shows whether it is new today or in since the last close, and below are New today, Close to it and Dropped today.", to: "/" },
      { tag: "New", icon: "bell", title: "Alerts on any page", text: "When a stock newly qualifies for a strategy, a popup comes with a chime and — if you allow it — a desktop notification. It closes by itself after 10 seconds; once a day per stock; switch it off on the page.", to: "/" },
      { tag: "Improved", icon: "scan", title: "First in the menu, no Run Scan", text: "Live Strategies now opens first, in place of the Setup Scanner. Strong and leading sectors are listed at the top, so you can see where the stocks come from.", to: "/" },
      { tag: "New", icon: "chart", title: "PRD and NRD from the evening scan", text: "Confirmed and forming divergences of the last close, in their own tabs. Cup, Value Buy, Weekly Sectors and Top Down stay end-of-day.", to: "/?tab=PRD" },
    ],
  },
  {
    id: "2026-12-21.1",
    date: "21 Dec 2026",
    title: "One Red entry alerts, live",
    subtitle: "In market hours the moment a One Red stock trades above its red candle's high, a popup tells you — on any page.",
    theme: "forest",
    art: "power",
    features: [
      { tag: "New", icon: "bell", title: "Popup the moment it triggers", text: "Every waiting One Red setup from the evening list is watched live. When the price reaches the entry (red high + 5 paise) a card comes up with the price, the stop and a chime — open the chart from it in one click.", to: "/one-red" },
      { tag: "New", icon: "bolt", title: "Live prices in the One Red list", text: "New and Waiting rows show the live price and how far it is from the entry; a setup that triggered today is marked with its time.", to: "/one-red" },
      { tag: "New", icon: "spark", title: "Desktop notifications, your choice", text: "Allow desktop notifications on the One Red page to get the alert even when the tab is in the background. Live entry alerts can be switched off there too.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-20.11",
    date: "20 Dec 2026",
    title: "Faster, smoother charts",
    subtitle: "Charts open quicker, glide under the mouse, zoom with buttons, and the RSI reads 60 strong / 40 weak.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "Improved", icon: "bolt", title: "Opens quicker", text: "A stock's candles and its saved file are now asked for together, so most charts open in about a second instead of four or five.", to: "/top-down" },
      { tag: "New", icon: "chart", title: "Zoom + / − buttons", text: "Zoom in and out with buttons on the chart and on each D · W · M pane — the zoom eases in smoothly and keeps the latest candles in view. Recent and Fit now work there too.", to: "/top-down" },
      { tag: "Improved", icon: "spark", title: "RSI 60 strong · 40 weak", text: "The RSI pane shades the 40–60 range, marks 50, and the legend says strong or weak. The RSI and Bollinger lines are drawn as smooth curves, the Bollinger band gets a soft shade behind the candles, and the crosshair glides instead of jumping candle to candle.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.10",
    date: "20 Dec 2026",
    title: "A smoother live chart",
    subtitle: "During market hours the chart now moves only its last candle on each tick — no redraw, no jump — and keeps your zoom when the window is resized.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "Improved", icon: "bolt", title: "Live candle glides", text: "Each live price updates just the current candle, its volume and the last RSI and Bollinger points, instead of redrawing the whole chart.", to: "/top-down" },
      { tag: "Improved", icon: "chart", title: "Zoom stays put", text: "Resizing the window or the panel no longer snaps the chart back to show every bar — it stays where you left it.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.9",
    date: "20 Dec 2026",
    title: "Leaders by strong and by leading sectors",
    subtitle: "The Leaders list now has two tabs — stocks of strong sectors and stocks of leading sectors — and the macro cards wear proper colour icons.",
    theme: "slate",
    art: "chart",
    features: [
      { tag: "Improved", icon: "grid", title: "Strong sectors · Leading sectors", text: "Pick Strong sectors (weekly RSI 60+, banks included) or Leading sectors (Sector Rotation's leading quadrant, FMCG and chemicals included); each shows its own leaders and sectors.", to: "/top-down" },
      { tag: "Improved", icon: "spark", title: "Colour icons for macro", text: "Dollar, US yield, crude, rupee, gold, silver and bitcoin now have their own colour icons instead of emoji.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.8",
    date: "20 Dec 2026",
    title: "Leaders of the strongest sectors",
    subtitle: "A short list of the market's strongest stocks — ranked by an RS rating from their % gains, checked by RSI, and taken only from sectors that are strong and leading.",
    theme: "ocean",
    art: "spark",
    features: [
      { tag: "New", icon: "chart", title: "RS rating 1–99", text: "Every liquid stock is ranked against all others by its % gain over 3, 6, 9 and 12 months — 99 beat everyone. Trading signals now show it too.", to: "/top-down" },
      { tag: "New", icon: "grid", title: "Six checks, by RSI and %", text: "A leader has RS 70+, monthly and weekly RSI 60+, daily RSI 50+, is within 25% of its 52-week high and 30%+ above its low — and belongs to a strong, leading sector.", to: "/top-down" },
      { tag: "New", icon: "spark", title: "Stages by RSI", text: "Each stock is labelled Stage 1 base, 2 uptrend, 3 topping or 4 downtrend from its weekly and monthly RSI.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.7",
    date: "20 Dec 2026",
    title: "Follow the money — FII and DII",
    subtitle: "The Top Down page now shows how much foreign and domestic institutions bought or sold — for the day, week, month and year, and FPI flows for the last five years.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "FII / DII every evening", text: "Net buying or selling of FIIs and DIIs in the cash market from NSE, with bought and sold amounts, plus week, month and year totals that build up day by day.", to: "/top-down" },
      { tag: "New", icon: "grid", title: "FPI month by month and 5 years back", text: "NSDL's confirmed FPI equity flow for each month of this year and for every year since 2021 — see at a glance when foreign money came in and when it left.", to: "/top-down" },
      { tag: "New", icon: "spark", title: "FII index futures", text: "How much of FIIs' index-future position is long — today 24.7%, heavily short — with a line of the last months.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.6",
    date: "20 Dec 2026",
    title: "The funnel remembers",
    subtitle: "Each level of the Top Down funnel now shows its last 12 weeks, and the page tells you the day a level changes — the turn is often the real signal.",
    theme: "amber",
    art: "spark",
    features: [
      { tag: "New", icon: "chart", title: "12-week strip", text: "Beside every level — Satellite, Helicopter, Aerial, Microscopic — a strip of its last 12 week closes and today, coloured strong, mixed or weak, with how long it has stayed that way.", to: "/top-down" },
      { tag: "New", icon: "bell", title: "Change alert", text: "When a level changes state on the last session — say the world goes from Weak to Mixed — a line at the top of the funnel says so.", to: "/top-down" },
      { tag: "Improved", icon: "grid", title: "Simpler menu", text: "Top Bottom Scanner is out of the menu for now; Top Bottom Backtesting stays.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.5",
    date: "20 Dec 2026",
    title: "From a sector to its stocks",
    subtitle: "Click any sector on the Top Down page to see which of its stocks lead and which lag — with their RSI on three timeframes and how they do against Nifty.",
    theme: "slate",
    art: "chart",
    features: [
      { tag: "New", icon: "grid", title: "Leaders and laggards", text: "Each sector opens a list of its stocks ranked by relative strength — the 3-month return minus Nifty's. Leaders beat the market, laggards trail it.", to: "/top-down" },
      { tag: "New", icon: "chart", title: "3/3 alignment", text: "Every stock shows its daily, weekly and monthly RSI side by side, with dots for how many are 60+. The 3/3 tab lists only stocks strong on all three. Click a stock for its chart.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.4",
    date: "20 Dec 2026",
    title: "Top down at a glance",
    subtitle: "The Top Down page now opens with a real funnel — world at the top, stocks at the point — so you see in one look which level is strong and which is weak.",
    theme: "forest",
    art: "spark",
    features: [
      { tag: "New", icon: "grid", title: "Satellite → Helicopter → Aerial → Microscopic", text: "Each level of the funnel is coloured by its state — green strong, amber weak, grey mixed — with one plain line beside it: which markets are weak, which work against India, which sectors lead.", to: "/top-down" },
      { tag: "New", icon: "spark", title: "What to do", text: "Under the funnel, one line turns the World and India verdicts into a plan, like \"India is strong but the world is weak — buy only in the strongest sectors, smaller size\". Click any level for its details.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.3",
    date: "20 Dec 2026",
    title: "Top Down Approach and a live Heatmap",
    subtitle: "Market Weather is now called Top Down Approach, it opens with a Satellite-to-Microscopic funnel that says plainly what is strong and what is weak — and the Heatmap can go live.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "New", icon: "bolt", title: "Live Heatmap", text: "Switch on Live on the Heatmap: during market hours the 1 Day colours follow Angel One's ticks, refreshed every 2 seconds. It stays off until you switch it on, and switching off ends it.", to: "/heatmap" },
      { tag: "Improved", icon: "chart", title: "Any timeframe in D · W · M", text: "The three-chart view still opens on daily, weekly and monthly — now each chart has its own menu to switch it to 15 min, 1 hour or any other timeframe.", to: "/top-down" },
      { tag: "New", icon: "grid", title: "Dow Jones, Nasdaq, Sensex, silver, bitcoin", text: "The US now shows S&P 500, Nasdaq 100 and Dow Jones in their own cards, India adds the Sensex, and Macro adds silver and bitcoin — each with its RSI and chart.", to: "/top-down" },
      { tag: "Improved", icon: "spark", title: "Satellite to Microscopic view", text: "The page now opens with a funnel — Satellite (world), Helicopter (India), Aerial (sectors), Microscopic (stocks) — each saying in one line whether it is strong or weak, which markets help India, and what to do.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.2",
    date: "20 Dec 2026",
    title: "Three timeframes at once, strong or weak at a glance",
    subtitle: "Every chart can now show daily, weekly and monthly side by side — and Market Weather says on top what is strong and what is weak.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "D · W · M on every chart", text: "Open any chart and press D · W · M: daily, weekly and monthly side by side over the whole page, each with its RSI. Single chart takes you back; a chart always opens single.", to: "/top-down" },
      { tag: "New", icon: "spark", title: "World, India, Sectors, Signals", text: "Each card counts what is strong (weekly RSI 60+) and weak (40 and below) and names them. Green helps an Indian trade, amber works against it — so a strong dollar shows in amber.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-20.1",
    date: "20 Dec 2026",
    title: "Market Weather: top down, by RSI",
    subtitle: "World first, then India, then sectors, then trading signals — every level read by its RSI, on one page.",
    theme: "ocean",
    art: "chart",
    features: [
      { tag: "New", icon: "grid", title: "World, country by country", text: "US, China, Hong Kong, Japan, Korea, Taiwan, UK, Germany, France plus the dollar, US yield, crude, USD/INR and gold — weekly and daily RSI, and a Risk-on / Neutral / Risk-off verdict for India.", to: "/top-down" },
      { tag: "New", icon: "chart", title: "India and sectors", text: "Nifty, Bank Nifty, Midcap, Smallcap, VIX and market breadth, then every sector index by weekly RSI. Click any card for its chart.", to: "/top-down" },
      { tag: "New", icon: "bolt", title: "Top-down trading signals", text: "Every NSE stock whose daily RSI crossed above 60 — only when India is not Risk-off and its sector is not weak — graded A / B / C by World + India + Sector, with a stop. Stocks falling below RSI 40 show as EXIT.", to: "/top-down" },
    ],
  },
  {
    id: "2026-12-19.12",
    date: "19 Dec 2026",
    title: "Best pick: New red only",
    subtitle: "A stock that has already broken out — like Glenmark on the weekly chart this week — is no longer the best pick.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Improved", icon: "scan", title: "Only a New red", text: "The best pick now comes only from New red — the red candle that just came. Waiting setups and breakouts stay in their own lists.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.11",
    date: "19 Dec 2026",
    title: "One Red: new reds and waiting ones apart",
    subtitle: "Inside the fresh One Red card, today's new red candles and the ones still waiting for a breakout now sit in two separate lists.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Improved", icon: "scan", title: "New red, then Waiting", text: "New red: the red candle came on the last session (or week / month). Waiting: the red came earlier, with no breakout and no second red yet — like Neuland Labs.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.10",
    date: "19 Dec 2026",
    title: "One Red: best pick, every rally in view",
    subtitle: "The scanner opens on rallies of 6% and more again, so setups like Ipca Labs, BHEL and PPL Pharma show straight away.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Best pick on top", text: "One stock picked as the best One Red for the tab you are on — rally, sector, A Group / F&O, a fresh red and the risk together — with the reasons shown. Click it for the chart.", to: "/one-red" },
      { tag: "Improved", icon: "scan", title: "Rally at least 6% by default", text: "Every One Red from a 6% rally shows when the page opens. For only the big ones, like Glenmark, pick 10%, 15% or 20% in the filters at the bottom.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.9",
    date: "19 Dec 2026",
    title: "One Red scanner",
    subtitle: "Every NSE stock, every evening: the first red candle after a big rally — in the strong sectors first.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "bell", title: "Holidays and big events, 3 days ahead", text: "From 3 days before, a notice sits at the top of every page: NSE holidays with the occasion (like Christmas on Friday 25 Dec), heavyweight company results and market events like the Budget.", to: "/one-red" },
      { tag: "New", icon: "grid", title: "Daily, Weekly and Monthly apart", text: "One tab for each timeframe, never mixed in one list — the page fades smoothly between them. A cleaner menu too: Ratio Charts, Stock Scanner, Scan History and Settings are gone from it. If an evening update ever does not come in, the scanner says so and asks you to contact your developer.", to: "/one-red" },
      { tag: "New", icon: "chart", title: "Logos and the chart right here", text: "Every stock shows its logo. Click a row and its chart opens on the same page, on the One Red's own timeframe — daily, weekly or monthly.", to: "/one-red" },
      { tag: "New", icon: "scan", title: "Fresh red, breakouts apart", text: "3 or more greens and a real move, then the first red candle. Fresh setups with no breakout yet (like Neuland Labs) are listed apart from today's breakouts — entry above the red high, stop at its low.", to: "/one-red" },
      { tag: "New", icon: "grid", title: "F&O and Equity tabs", text: "All stocks together, or F&O and cash-only equity stocks in their own tabs, with the count on each.", to: "/one-red" },
      { tag: "New", icon: "grid", title: "Strong and leading sectors", text: "Opens on strong sectors (daily, weekly and monthly RSI above 60) plus the sectors leading in Weekly Sectors. Switch to any sector, A Group only, a bigger rally or more greens.", to: "/one-red" },
      { tag: "New", icon: "bell", title: "Running rallies on top, weekly and monthly too", text: "Stocks still rallying (like Sun Pharma and Poly Medicure) come first. One Red on weekly and monthly candles shows too, only after a big rally. Filters sit at the bottom.", to: "/one-red" },
      { tag: "New", icon: "chart", title: "Backtest in one click", text: "Backtest any stock from the scanner straight away on its full daily history.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.6",
    date: "19 Dec 2026",
    title: "One Red: your capital, cleaner RSI",
    subtitle: "Set your own capital and risk a trade, add RSI rules in a tidier panel, and no more failed runs while another is still going.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "bell", title: "Your own capital and risk", text: "Type any capital and risk % a trade in Backtest a stock — the page shows the rupees at risk. Default stays ₹1 crore at 1%.", to: "/one-red" },
      { tag: "Improved", icon: "chart", title: "RSI panel made clear", text: "Quick picks for RSI 58-65, 38-45, weekly above 60 and monthly above 50; each rule on its own line with timeframe, from and to, and a plain-words summary.", to: "/one-red" },
      { tag: "Fixed", icon: "scan", title: "No more \"could not run\" while busy", text: "If a backtest is already running on the server, a new one now waits and starts by itself. If the server restarts mid-run, the page says so clearly.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.5",
    date: "19 Dec 2026",
    title: "One Red: 1 to 6 greens",
    subtitle: "Choose how many green candles must come before the red: 1, 2, 3, 4, 5 or 6.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "grid", title: "Greens before the red: 1+ to 6+", text: "In the filters of Backtest a stock, pick 1+ to 6+ — the red candle counts only after that many greens in a row. Works for stocks, Nifty and Bank Nifty.", to: "/one-red" },
      { tag: "Improved", icon: "scan", title: "Tidier Nifty 50 / Bank Nifty buttons", text: "The index buttons next to the stock search are now square and the same height as the other fields, also while a run is going.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.4",
    date: "19 Dec 2026",
    title: "Index One Red and quick filters",
    subtitle: "Nifty and Bank Nifty now run on their own One Red rules inside Backtest a stock, and the common filters are one click away.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "bell", title: "Index One Red for Nifty and Bank Nifty", text: "The old index rules are back in the same tab: 2R target, futures lots on margin, futures costs, slippage in points, walked on 1-minute candles. Or switch to the stock rules.", to: "/one-red" },
      { tag: "New", icon: "chart", title: "RSI 58-65 and RSI 38-45 in one click", text: "Quick filter chips for the two RSI bands. Add any other range with + Add RSI, on any timeframe.", to: "/one-red" },
      { tag: "New", icon: "grid", title: "1 green or 2 greens", text: "Choose whether the red candle needs one green or two greens before it — for stocks and indexes.", to: "/one-red" },
      { tag: "Improved", icon: "scan", title: "Same result as before", text: "Bank Nifty 30 minute, 1 Apr – 31 May with the index rules gives the same 13 trades, 61.5% win and +₹7.11 lakh as the old tab.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.3",
    date: "19 Dec 2026",
    title: "One Red on every timeframe, with your own RSI",
    subtitle: "Search a stock and One Red runs on 5 minute to weekly at once. Add RSI rules of any timeframe — weekly, monthly, anything.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "grid", title: "Pick your timeframes", text: "Choose any of 5 minute, 15 minute, 30 minute, 1 hour, daily and weekly — one or all — and press Run. They line up in one table; click one for its trades and chart.", to: "/one-red" },
      { tag: "New", icon: "chart", title: "+ Add RSI, any timeframe", text: "Set your own RSI range, e.g. weekly RSI above 60, or monthly above 50. Add as many as you like; a trade needs all of them.", to: "/one-red" },
      { tag: "New", icon: "scan", title: "Live higher-timeframe RSI", text: "A weekly RSI on a 15 minute chart is the weekly RSI as it stood at that moment — nothing from the future.", to: "/one-red" },
      { tag: "Improved", icon: "scan", title: "Runs only when you press Run", text: "Pick the stock, set RSI and filters at ease — nothing runs until you press Run Backtest. A note shows if settings changed since the last run.", to: "/one-red" },
      { tag: "Improved", icon: "bell", title: "Nifty and Bank Nifty in the same backtest", text: "Pick Nifty 50 or Bank Nifty next to the stock search — same rules, timeframes, RSI and filters as a stock. The separate tab is gone.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19.2",
    date: "19 Dec 2026",
    title: "Backtest One Red on any stock",
    subtitle: "Search a stock and One Red runs on its full history at once — with a chart of every trade.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "scan", title: "Search a stock, see its result", text: "Like Top Bottom: pick a stock and the backtest runs by itself on 3 years of 15 minute and 1 hour candles, or 15 years of daily.", to: "/one-red" },
      { tag: "New", icon: "chart", title: "Chart of every trade", text: "Candles with a buy arrow at each entry and the exit in R. Click a trade to zoom to it and see its red high and stop.", to: "/one-red" },
      { tag: "New", icon: "grid", title: "Filters in one click", text: "RSI 58-65, above the 20 SMA, minimum stop, 3 trades a day, time zones — the result updates as you switch them.", to: "/one-red" },
      { tag: "New", icon: "bell", title: "Nifty 50 report", text: "All 52 Nifty 50 stocks on 15 minute, 1 hour and daily, every filter mix, ₹1 crore at 1% risk, after all charges.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-19",
    date: "19 Dec 2026",
    title: "One Red, now on stocks",
    subtitle: "The One Red setup tested on the Nifty 50 stocks — 15 minute, 1 hour and daily — on ₹1 crore at 1% risk.",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "New", icon: "chart", title: "Every timeframe side by side", text: "Trades, win %, average R, gross, charges, net, drawdown and months in profit for 15 minute, 1 hour and daily.", to: "/one-red" },
      { tag: "New", icon: "grid", title: "With and without filters", text: "RSI 58-65, above the 20 SMA, a minimum stop size, 3 trades a day and intraday time zones — alone and together.", to: "/one-red" },
      { tag: "New", icon: "scan", title: "Where the money went", text: "Charges by type (STT, exchange, GST, stamp, brokerage) and slippage, the first half against the second half, and the best and worst stocks.", to: "/one-red" },
    ],
  },
  {
    id: "2026-12-18.2",
    date: "18 Dec 2026",
    title: "USD/INR chart",
    subtitle: "When USD/INR goes up the Nifty usually falls, and when it goes down the Nifty usually rises. Now you can watch both.",
    theme: "slate",
    art: "chart",
    features: [
      { tag: "New", icon: "rotate", title: "USD/INR page in the menu", text: "USD/INR and the Nifty on one chart, how often they moved the opposite way, and every week side by side.", to: "/usd-inr" },
      { tag: "New", icon: "chart", title: "Full USD/INR chart", text: "Daily, weekly and intraday candles with RSI, from the front-month NSE USD/INR future. Also one click away in the top bar.", to: "/?chart=USDINR" },
    ],
  },
  {
    id: "2026-12-18",
    date: "18 Dec 2026",
    title: "Power is now a sector",
    subtitle: "NTPC, Power Grid, Tata Power, Adani Power, JSW Energy, NHPC and more — tracked as their own sector.",
    theme: "amber",
    art: "power",
    features: [
      { tag: "New", icon: "bolt", title: "Power sector", text: "All 23 NSE power-industry stocks as one sector. NSE's own Nifty Power index is only six months old, so the sector line is the equal-weight average of its stocks.", to: "/weekly-sectors" },
      { tag: "New", icon: "rotate", title: "In Sector Rotation", text: "See whether Power is leading now, its year-by-year record and its steady leaders.", to: "/sector-rotation" },
      { tag: "Improved", icon: "scan", title: "Strong-sector checks", text: "The evening scans now judge Power on its daily, weekly and monthly RSI like every other sector.", to: "/" },
    ],
  },
  {
    id: "2026-12-17.2",
    date: "17 Dec 2026",
    title: "Numerology is here",
    subtitle: "Your Life Path, core numbers, personal year and more — all from your date of birth and name.",
    theme: "wine",
    art: "numerology",
    features: [
      { tag: "New", icon: "book", title: "Numerology page", text: "Your Life Path, Mulank, Bhagyank, name numbers, personal year, month and day, life stages and the Lo Shu grid.", to: "/numerology" },
      { tag: "New", icon: "pdf", title: "Download a PDF report", text: "One button makes a full A4 report of all your numbers, profiles, cycles, Lo Shu grid and action plan.", to: "/numerology" },
      { tag: "New", icon: "lotus", title: "A guide on every number", text: "Tap any number to read what it means in simple English — personality, strengths, what to watch and a daily plan.", to: "/numerology" },
      { tag: "New", icon: "chart", title: "Numerology and the market", text: "Which stocks' numbers match yours and which days suit you, with a 20-year test of whether numbers move the market.", to: "/numerology" },
    ],
  },
  {
    id: "2026-12-16",
    date: "16 Dec 2026",
    title: "Data that updates by itself",
    theme: "ocean",
    art: "cloud",
    features: [
      { tag: "Improved", icon: "cloud", title: "Evening data from the cloud", text: "The end-of-day NSE data now updates every evening on its own, even when your computer is off." },
    ],
  },
  {
    id: "2026-12-14",
    date: "14 Dec 2026",
    title: "Scans and Cup Breakout",
    theme: "forest",
    art: "chart",
    features: [
      { tag: "Improved", icon: "scan", title: "Scans run when you click", text: "A scan starts only from its button, and the weekly report updates once per weekly close — not again and again." },
      { tag: "Fixed", icon: "cup", title: "Cup Breakout: recent breakouts", text: "A stock shows as a Recent Breakout only while the price is still above the breakout level.", to: "/cup-breakout" },
    ],
  },
];

export const OPEN_WHATS_NEW = "scanner:open-whats-new";
const SEEN_KEY = "scanner.whatsNew.seen";
const latest = RELEASES[0];

/** Header colours per theme: deep → deeper background, a warm highlight, the button colour and a soft icon tile. */
const THEMES: Record<Theme, Record<string, string>> = {
  wine: { "--wn-a": "#6a2434", "--wn-b": "#3b1019", "--wn-hi": "#e9c27b", "--wn-btn": "#6a2434", "--wn-tile": "#f6e7e4", "--wn-ink": "#6a2434", "--wn-cream": "#fbf6ef" },
  ocean: { "--wn-a": "#0f4c6e", "--wn-b": "#0a2b40", "--wn-hi": "#8fd8c8", "--wn-btn": "#0f4c6e", "--wn-tile": "#e3f0f6", "--wn-ink": "#0f4c6e", "--wn-cream": "#f3f8fa" },
  forest: { "--wn-a": "#1d5a47", "--wn-b": "#0e3126", "--wn-hi": "#cfe6a8", "--wn-btn": "#1d5a47", "--wn-tile": "#e4f1ea", "--wn-ink": "#1d5a47", "--wn-cream": "#f4f8f4" },
  amber: { "--wn-a": "#7a4a0c", "--wn-b": "#3a2205", "--wn-hi": "#f4c66a", "--wn-btn": "#7a4a0c", "--wn-tile": "#f8ecd6", "--wn-ink": "#7a4a0c", "--wn-cream": "#fcf7ee" },
  slate: { "--wn-a": "#1e3a5f", "--wn-b": "#0f1f35", "--wn-hi": "#9cc3f0", "--wn-btn": "#1e3a5f", "--wn-tile": "#e6edf6", "--wn-ink": "#1e3a5f", "--wn-cream": "#f5f7fa" },
};

function readSeen(): string | null {
  try { return localStorage.getItem(SEEN_KEY); } catch { return null; }
}
function markSeen() {
  try { localStorage.setItem(SEEN_KEY, latest.id); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(SEEN_KEY));
}

/** True while the newest release has not been seen on this device (for the header dot). */
export function useHasUnseen() {
  const [unseen, setUnseen] = useState(() => readSeen() !== latest.id);
  useEffect(() => {
    const on = () => setUnseen(readSeen() !== latest.id);
    window.addEventListener(SEEN_KEY, on);
    return () => window.removeEventListener(SEEN_KEY, on);
  }, []);
  return unseen;
}

const svg = (children: ReactNode, size = 26) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const ICONS: Record<Icon, ReactNode> = {
  book: svg(<><path d="M3 5.5c2.8-1.2 5.8-1.2 9 .8 3.2-2 6.2-2 9-.8V19c-2.8-1.2-5.8-1.2-9 .8-3.2-2-6.2-2-9-.8z" /><path d="M12 6.3v13.5" /></>),
  pdf: svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M8 12.5h5M8 15.5h3" /><rect x="11.5" y="15" width="8" height="5" rx="1.2" fill="currentColor" stroke="none" /><text x="15.5" y="18.9" textAnchor="middle" fontSize="3.6" fontWeight="700" fill="#fff" stroke="none">PDF</text></>),
  lotus: svg(<><path d="M12 19c-3-2-4.5-5-4.5-8.5C9.5 11.5 11 13 12 15c1-2 2.5-3.5 4.5-4.5C16.5 14 15 17 12 19z" /><path d="M12 15c0-3.5.8-6.5 0-10-.8 3.5 0 6.5 0 10z" /><path d="M7.5 10.5C5 10.5 3.5 12 3 14c2.5 2.5 6 3.8 9 5M16.5 10.5c2.5 0 4 1.5 4.5 3.5-2.5 2.5-6 3.8-9 5" /></>),
  chart: svg(<><path d="M4 19h16" /><path d="M6 15l4-4 3 3 5-6" /><path d="M15 8h3v3" /></>),
  cloud: svg(<><path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9H7z" /><path d="M12 11v5M9.8 13.8L12 16l2.2-2.2" /></>),
  scan: svg(<><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><path d="M8 13l2.5 2.5L16 10" /></>),
  cup: svg(<><path d="M3 7c1 7 4 10 9 10s8-3 9-10" /><path d="M17 9l3-3 1 4" /></>),
  bell: svg(<><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>),
  grid: svg(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" /></>),
  bolt: svg(<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z" />),
  rotate: svg(<><path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 4v4.5h-4.5" /><path d="M12 8v4l3 2" /></>),
  spark: svg(<><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></>),
};

/** The header illustration, drawn in the theme's highlight colour. */
function HeaderArt({ art }: { art: Art }) {
  if (art === "numerology") {
    const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    return (
      <svg className="wn-art" viewBox="0 0 160 160" aria-hidden="true">
        <circle cx="80" cy="80" r="72" className="wn-art-line" />
        <circle cx="80" cy="80" r="52" className="wn-art-line wn-art-faint" />
        {digits.map((d, i) => {
          const a = (i / 9) * Math.PI * 2 - Math.PI / 2;
          return <text key={d} x={80 + Math.cos(a) * 62} y={80 + Math.sin(a) * 62 + 3.5} textAnchor="middle" className="wn-art-digit">{d}</text>;
        })}
        {Array.from({ length: 8 }, (_, i) => {
          const deg = (i / 8) * 360, a = (deg * Math.PI) / 180, cx = 80 + Math.cos(a) * 24, cy = 80 + Math.sin(a) * 24;
          return <ellipse key={i} cx={cx} cy={cy} rx="22" ry="8" transform={`rotate(${deg} ${cx} ${cy})`} className="wn-art-line wn-art-faint" />;
        })}
        <text x="80" y="97" textAnchor="middle" className="wn-art-big">9</text>
      </svg>
    );
  }
  if (art === "power") {
    return (
      <svg className="wn-art" viewBox="0 0 160 160" aria-hidden="true">
        <circle cx="80" cy="80" r="70" className="wn-art-line wn-art-faint" />
        <circle cx="80" cy="80" r="52" className="wn-art-line wn-art-faint" />
        <path d="M88 26L48 88h28l-6 46 42-64H82z" className="wn-art-fill" />
        <path d="M88 26L48 88h28l-6 46 42-64H82z" className="wn-art-line" />
        {[0, 60, 120, 180, 240, 300].map((d) => {
          const a = (d * Math.PI) / 180;
          return <line key={d} x1={80 + Math.cos(a) * 60} y1={80 + Math.sin(a) * 60} x2={80 + Math.cos(a) * 68} y2={80 + Math.sin(a) * 68} className="wn-art-line" />;
        })}
      </svg>
    );
  }
  if (art === "chart") {
    return (
      <svg className="wn-art" viewBox="0 0 160 160" aria-hidden="true">
        {[[30, 98, 120, 88, 126], [52, 92, 78, 70, 98], [74, 80, 94, 74, 104], [96, 90, 62, 54, 96], [118, 62, 44, 36, 70]].map(([x, o, c, h, l]) => (
          <g key={x}><line x1={x} y1={h} x2={x} y2={l} className="wn-art-line" /><rect x={x - 7} y={Math.min(o, c)} width="14" height={Math.abs(o - c)} rx="2" className="wn-art-fill" /></g>
        ))}
        <path d="M22 128 C60 120 90 90 140 40" className="wn-art-line wn-art-faint" />
      </svg>
    );
  }
  if (art === "cloud") {
    return (
      <svg className="wn-art" viewBox="0 0 160 160" aria-hidden="true">
        <path d="M48 104a22 22 0 0 1-3-43.8A30 30 0 0 1 103 50a25 25 0 0 1 5 54z" className="wn-art-line" />
        <path d="M80 70v34M68 92l12 12 12-12" className="wn-art-line" />
        <path d="M30 128h100" className="wn-art-line wn-art-faint" />
      </svg>
    );
  }
  return (
    <svg className="wn-art" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" className="wn-art-line" />
    </svg>
  );
}

function Sparkles() {
  return (
    <svg className="wn-sparkles" viewBox="0 0 300 120" preserveAspectRatio="none" aria-hidden="true">
      {[[20, 24, 5], [250, 18, 6], [210, 96, 4], [276, 70, 3.5], [140, 14, 3]].map(([x, y, r], i) => (
        <path key={i} d={`M${x} ${y - r}L${x + r * 0.3} ${y - r * 0.3}L${x + r} ${y}L${x + r * 0.3} ${y + r * 0.3}L${x} ${y + r}L${x - r * 0.3} ${y + r * 0.3}L${x - r} ${y}L${x - r * 0.3} ${y - r * 0.3}Z`} />
      ))}
    </svg>
  );
}

export function WhatsNew({ hold = false }: { hold?: boolean }) {
  const [open, setOpen] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const navigate = useNavigate();

  // Show the newest release once per device, a moment after the app opens (not while a new version is loading).
  useEffect(() => {
    if (hold || readSeen() === latest.id) return;
    const t = window.setTimeout(() => setOpen(true), 1200);
    return () => window.clearTimeout(t);
  }, [hold]);
  useEffect(() => {
    const on = () => { setShowOld(false); setOpen(true); };
    window.addEventListener(OPEN_WHATS_NEW, on);
    return () => window.removeEventListener(OPEN_WHATS_NEW, on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (!open) return null;
  function close() { markSeen(); setOpen(false); }
  const go = (to: string) => { close(); navigate(to); };
  const style = THEMES[latest.theme ?? "slate"] as CSSProperties;

  return createPortal(
    <div className="wn-overlay" onClick={close}>
      <div className="wn-dialog" style={style} role="dialog" aria-modal="true" aria-labelledby="wn-title" onClick={(e) => e.stopPropagation()}>
        <div className="wn-head">
          <Sparkles />
          <HeaderArt art={latest.art ?? "spark"} />
          <span className="wn-pill">{ICONS.spark} What's new — {latest.date}</span>
          <h2 id="wn-title">{latest.title}</h2>
          {latest.subtitle && <p className="wn-sub">{latest.subtitle}</p>}
          <button type="button" className="wn-x" onClick={close} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
          <svg className="wn-wave" viewBox="0 0 600 40" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 26 C150 6 300 44 450 22 C520 12 570 14 600 18 L600 40 L0 40 Z" className="wn-wave-fill" />
            <path d="M0 26 C150 6 300 44 450 22 C520 12 570 14 600 18" className="wn-wave-line" />
          </svg>
        </div>
        <div className="wn-body">
          <ul className="wn-list">
            {latest.features.map((f) => {
              const inner = (
                <>
                  <span className="wn-tile">{ICONS[f.icon ?? "spark"]}</span>
                  <span className="wn-card-text">
                    <span className="wn-item-top">
                      {f.tag && <span className={`wn-tag wn-tag-${f.tag.toLowerCase()}`}>{f.tag}</span>}
                      <b>{f.title}</b>
                    </span>
                    <span className="wn-card-desc">{f.text}</span>
                  </span>
                  {f.to && (
                    <span className="wn-go" aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                    </span>
                  )}
                </>
              );
              return (
                <li key={f.title}>
                  {f.to
                    ? <button type="button" className="wn-card wn-card-link" onClick={() => go(f.to!)}>{inner}</button>
                    : <div className="wn-card">{inner}</div>}
                </li>
              );
            })}
          </ul>
          {RELEASES.length > 1 && (
            <div className="wn-old">
              <button type="button" className="wn-old-toggle" onClick={() => setShowOld((v) => !v)} aria-expanded={showOld}>
                {showOld ? "Hide earlier updates" : "Earlier updates"}
              </button>
              {showOld && RELEASES.slice(1).map((r) => (
                <div key={r.id} className="wn-old-rel">
                  <p className="wn-old-date">{r.date} · {r.title}</p>
                  <ul>{r.features.map((f) => <li key={f.title}><b>{f.title}</b> — {f.text}</li>)}</ul>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="wn-foot">
          <span className="wn-foot-note">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
            You can open this again from "What's new" at the top.
          </span>
          <button type="button" className="wn-ok" onClick={close}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
