import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LUCKY, PLANET } from "./numerology";

/**
 * Numerology guide (2026-12-16, owner: "ek guide har ek ke liye pass me rahega ... first time jo bhi dekhega uske liye
 * complex rahega", then "jo bhi number unko touch karu ek guide khule", then "simple english me karo ... 10 class ka
 * student bhi samjh sake").
 * Section headings have a small "?" and every number opens a guide window: what it is, how YOUR number was worked out,
 * what it means, more detail, and an affirmation plan. All text is plain English a school student can follow.
 */

type Entry = { title: string; what: string; how?: string; read?: string; more?: string[] };

export const GUIDE: Record<string, Entry> = {
  // ---- core ----
  dob: { title: "Numbers from your date of birth", what: "These three numbers come only from your date of birth.", how: "Keep adding the digits until only one digit is left. Example: 27 → 2 + 7 = 9." },
  lifePath: { title: "Life Path", what: "Your most important number. It shows the main direction of your life, your nature, and what you are here to learn.", how: "Reduce the day, the month and the year to one digit each, then add the three together. 11, 22 and 33 are not reduced (they are called master numbers).", read: "If you read only one number, read this one first." },
  birthday: { title: "Birthday number", what: "A natural talent you were born with.", how: "Only the day you were born. Born on the 14th → 1 + 4 = 5." },
  attitude: { title: "Attitude number", what: "How you come across when people meet you for the first time.", how: "Day of birth + month of birth. 14 December → 14 + 12 = 26 → 2 + 6 = 8." },
  name: { title: "Numbers from your name", what: "Every letter has a number. These numbers come from adding up the letters of your name.", how: "A = 1, B = 2 … I = 9, then J starts again at 1.", read: "Type the name people actually call you by." },
  destiny: { title: "Destiny (Expression)", what: "Your abilities — the kind of work you are built for.", how: "Add up every letter of your full name." },
  soulUrge: { title: "Soul Urge (Heart's desire)", what: "What you truly want deep inside.", how: "Add up only the vowels (A, E, I, O, U) in your name." },
  personality: { title: "Personality", what: "How other people see you from the outside.", how: "Add up only the consonants (every letter except A, E, I, O, U)." },
  maturity: { title: "Maturity", what: "The side of you that grows stronger as you get older (usually after 40).", how: "Life Path + Destiny." },
  letters: { title: "Letter values", what: "Each letter of your name and its number. The lighter letters are vowels." },
  hiddenPassion: { title: "Hidden passion", what: "The number that appears most often in your name — your strongest natural pull." },
  karmicLessons: { title: "Karmic lessons", what: "Numbers that are missing from your name. These are qualities you are meant to learn in this life." },
  mulank: { title: "Mulank and Bhagyank", what: "The traditional Indian way of reading numbers. Mulank (root number) shows your nature. Bhagyank (destiny number) shows your luck and path.", how: "Mulank: add the digits of your birth day (14 → 5). Bhagyank: add every digit of your full date of birth (14-12-1990 → 27 → 9). Each number has a planet, lucky days and colours.", read: "Friendly numbers are believed to suit you. Less friendly numbers may cause friction." },
  karmicDebt: { title: "Karmic debt", what: "Numerology says we carry a few unfinished lessons from a past life — like a debt we must repay in this life. This is called karmic debt.",
    how: "While adding your Life Path, Birthday or name number, if 13, 14, 16 or 19 appears before the final single digit, that is a karmic debt. Example: born on the 16th → 1 + 6 = 7, so it is written '16/7', not just 7.",
    read: "It is not bad luck or a punishment. It only means you need a little more effort and care in one area of life. Once you learn the lesson, it often becomes your biggest strength.",
    more: [
      "Why it happens: tradition says something was misused in a past life — 13 laziness, 14 freedom, 16 pride, 19 power. The same lesson comes back in this life.",
      "13/4 — the lesson of hard work: shortcuts and laziness do not work; success comes from slow, steady effort. Do: keep a daily routine and finish what you start.",
      "14/5 — the lesson of self-control: too much risk, hurry or sudden change causes loss. Do: set limits in everything. In trading: avoid overtrading and oversized positions.",
      "16/7 — the lesson of pride: a sudden fall or change may come that breaks the ego. Do: stay humble, be honest, keep relationships sincere.",
      "19/1 — the lesson of power: the habit of doing everything alone. Do: ask for help, accept it, and listen to others.",
      "If none of these numbers appear in your chart, this box will not show at all — which means you have no karmic debt.",
    ] },
  // ---- cycles ----
  today: { title: "Today's numbers", what: "Numerology says life moves in a 9-year cycle. Every year, month and day has a number for you.", read: "Personal numbers belong only to you. Universal numbers are the same for everyone." },
  personalYear: { title: "Personal Year", what: "The main theme of your year — what kind of work and mood the whole year brings you.", how: "Your birth day + your birth month + the current year, all added together. 1 = new start … 9 = finish and clear out.", read: "In a 1 year, start new things. In a 9 year, finish old things.",
    more: [
      "It is one step in your 9-year cycle: 1 (plant seeds) → 4 (work hard) → 8 (harvest and money) → 9 (clean up). Each year moves to the next step.",
      "It changes on 1 January, not on your birthday (this is what most numerologists follow).",
      "Think of the year as the season, the month as a week inside that season, and the day as that day's weather.",
    ] },
  personalMonth: { title: "Personal Month", what: "The theme of this month for you — the colour of this month inside your Personal Year.", how: "Personal Year + the month's number (Jan = 1 … Dec = 12).",
    more: [
      "It changes on the 1st of every month.",
      "The year's theme always stays on top. For example, a month 5 (change) inside a year 4 (hard work) brings change, but in a hard-working way.",
      "For planning: make big decisions and new starts in a 1 or 8 month; finish and clear things out in a 9 month.",
    ] },
  personalDay: { title: "Personal Day", what: "What today is like for you — which kind of work feels easy today and what to avoid.", how: "Personal Month + today's date.",
    read: "Personal Day is the smallest cycle. Use it to plan your day. For big decisions, the Personal Year and Month matter more.",
    more: [
      "It changes every night at 12. So tomorrow's number is one more than today's (after 9 it goes back to 1).",
      "The Universal Day is the same for everyone. Your Personal Day is only yours, because it adds your birth day and month.",
      "In the market: do not treat this number as a buy or sell signal. In 20 years of data, the market did not behave differently on any day number (see the test in the Market tab). Use it for your mood and discipline — for example, avoid rushing on a 5 day and stick to your plan on a 4 day.",
      "Further down, 'Days this month' shows your Personal Day for every date — tap any day to read its meaning.",
    ] },
  universalYear: { title: "Universal Year", what: "This year's number — the same for everyone. Think of it as the world's 'weather'.", how: "Add the digits of the year. 2026 → 2 + 0 + 2 + 6 = 10 → 1.",
    more: ["Personal numbers are for you; universal numbers are for everyone. When both are the same, that theme is believed to feel stronger."] },
  universalMonth: { title: "Universal Month", what: "This month's number — the same for everyone.", how: "Universal Year + the month." },
  universalDay: { title: "Universal Day", what: "Today's date as a number — the same for everyone. This is the number used for the market too.", how: "Universal Month + today's date.",
    more: ["If today's Universal Day equals your Life Path or Mulank, or is a friendly number, the day is said to suit you (the 'For you' box in the Market tab shows this)."] },
  monthsCal: { title: "Month by month", what: "Your number for each month of the chosen year. Use ‹ › to see other years. Tap a month to read its meaning." },
  daysCal: { title: "Days this month", what: "Your Personal Day for every date this month — handy for planning." },
  nineYear: { title: "The 9-year cycle", what: "Your Personal Year for the next 9 years — one full cycle from 1 (start) to 9 (finish)." },
  // ---- life stages ----
  pinnacles: { title: "Pinnacles and Challenges", what: "Life is split into 4 big stages. Each stage has an opportunity (pinnacle) and a lesson (challenge).", how: "Worked out from your birth month, day and year. The first stage ends at age 36 minus your Life Path.", read: "The row marked \"now\" is the stage you are in today." },
  pinnacle: { title: "Pinnacle (the stage's opportunity)", what: "The kind of opportunities and work that open up for you in this stage." },
  challenge: { title: "Challenge (the stage's lesson)", what: "What you need to work on in this stage.", how: "The difference between two numbers (one minus the other), so it is always 0 to 8." },
  periods: { title: "Period cycles", what: "Life split into 3 long parts: youth (learning years), middle years (working years) and later years (harvest years).", how: "From your birth month, day and year, in that order." },
  // ---- lo shu ----
  loshu: { title: "Lo Shu grid", what: "An old Chinese 3×3 'magic square', widely used in India. Each box holds one number from 1 to 9.", how: "Each digit of your date of birth (plus your Mulank and Bhagyank) is placed in its own box. Zero is not counted.", read: "A number that appears many times (like 999) is strong in you. An empty box (—) is a quality you have less of.",
    more: [
      "Example: 14-08-1990 → digits 1, 4, 8, 1, 9, 9 (zeros are skipped). 1 appears twice → its box shows 11; 9 twice → 99; boxes 2, 3, 5, 6 and 7 are empty.",
      "Each box has a fixed quality: 1 speaking, 2 understanding, 3 memory, 4 planning, 5 balance, 6 family, 7 learning and luck, 8 money and detail, 9 energy.",
      "An empty box is not a weakness — it is homework. You can build that quality with practice.",
      "Lines (planes): if all three boxes in a line are filled, you have that full strength. For example, 4-5-6 is called the Golden Yog.",
    ] },
  loshuCell: { title: "Lo Shu box", what: "How many times this number appears in your date of birth, and what that means." },
  planes: { title: "Planes (lines)", what: "Three boxes in a line make a 'plane'. A full line (all three numbers present) is a strength of yours.", read: "Green = full line. The Golden Yog (4-5-6) and Silver Yog (2-5-8) are traditionally seen as lucky." },
  // ---- match ----
  match: { title: "Matching two people", what: "Compares your numbers with someone else's — a partner, family member or business partner.", read: "Friendly = the numbers get along; challenging = there may be friction; neutral = neither good nor bad." },
  // ---- market ----
  forYou: { title: "The market for you", what: "Which numbers, days and stocks suit you, based on your Mulank, Bhagyank and Life Path.", how: "A stock's NSE listing date is treated as its date of birth. We work out its Life Path and compare it with your numbers: same number = best, friendly number = good, clashing number = weak.", read: "This is only a numerology match. Always trade on the chart and the scanner's signals." },
  marketToday: { title: "Today's market numbers", what: "The numbers for today's date, plus numbers for Nifty and Bank Nifty as if each index were a person.", how: "An index's 'birthday' is its base date: Nifty 50 = 3 Nov 1995, Nifty Bank = 1 Jan 2000." },
  coming: { title: "Coming trading days", what: "The universal number of each coming weekday, and how often Nifty went up on days with that number in the past.", read: "Green = more often than the usual 54%, red = less often. The difference is very small — see the test below." },
  tests: { title: "Tested on real data", what: "We checked every number against 20 years of NSE data — does the market really behave differently on days with that number?", how: "Days are grouped by their number. For each group: how many days, the average return, how often the market closed up, the size of the move, and big moves.", read: "z shows how unusual a number is. Below 2 = normal chance, 2 to 3 = slight, 3 or more = stands out. So far, no number stands out." },
  scannerStocks: { title: "Numbers of scanner stocks", what: "Cup Breakout and Value Buy stocks with their own numbers (NSE listing date = the stock's date of birth).", read: "Use the filters to see the best matches for you, or stocks whose personal day matches today." },
  lookup: { title: "Look up a stock", what: "The numbers of any NSE stock — from its listing date and company name — and how well it matches you.", read: "Type a symbol or company name and pick it from the list. Add a price to see number levels too." },
  levels: { title: "Number levels", what: "Prices whose digits add up to the stock's Life Path — a Gann-like idea some traders follow.", read: "Red = below the current price, green = above. These are untested; do not treat them as support or resistance." },
};

// ---- the meaning of every number ------------------------------------------------------------------------------------
export const NUMBER_HI: Record<number, { naam: string; gun: string; dhyan: string; kaam: string; tip: string; about?: string }> = {
  1: { naam: "The Leader", gun: "Confidence, making your own decisions, the courage to start new things, staying ahead.", dhyan: "Stubbornness, ego, not listening to others, loneliness.", kaam: "Own business, management, government, leadership roles.", tip: "Listen to others too — with a team behind you, you go further.",
    about: "If 1 is your number, you are a natural leader. You like to decide things yourself and you are not afraid to go first. People look to you when something new has to be started. The good thing about this number is courage and self-belief: you can turn an idea into action quickly, and you rarely give up. You match best with people who respect your independence, and you shine in roles where you can take charge. Your growth comes when you also listen — then people follow you happily, not just because you are in front." },
  2: { naam: "The Peacemaker", gun: "Understanding, teamwork, thinking with the heart, warm relationships, tact.", dhyan: "Being too emotional, getting hurt easily, delaying decisions.", kaam: "Partnerships, counselling, HR, art, music, service.", tip: "Speak up for yourself too — you don't have to give in every time.",
    about: "If 2 is your number, you are a gentle and caring person who understands others easily. You notice small feelings that other people miss, so friends often come to you for advice. The good thing about this number is that you bring peace: you can join people together, solve fights and make a team work well. You match best in partnerships and teamwork, where your patience is valued. Your growth comes when you trust yourself and speak up — your opinion matters as much as anyone else's." },
  3: { naam: "The Communicator", gun: "A gift for speaking and writing, creativity, cheerfulness, sharing knowledge.", dhyan: "Scattered energy, overspending, leaving work half-done.", kaam: "Teaching, media, marketing, writing, advising, consulting.", tip: "Finish one thing at a time.",
    about: "If 3 is your number, you are cheerful, creative and good with words. You can make people smile, explain things simply and bring life to any group. The good thing about this number is expression: you can teach, write, sell or present ideas in a way that others enjoy. You match best with places where you can talk, create and share. Your growth comes when you focus on one goal at a time and finish it — then your talent turns into real results." },
  4: { naam: "The Builder", gun: "Hard work, discipline, practical thinking, reliability, building systems.", dhyan: "Sudden changes, being rigid, worrying too much.", kaam: "Engineering, accounts, construction, technology, operations.", tip: "Accept change — not everything goes to plan.",
    about: "If 4 is your number, you are hard-working, honest and reliable. You like order, plans and doing things the right way, step by step. The good thing about this number is that people can depend on you: whatever you build is strong and lasts a long time. You match best with work that needs patience, systems and discipline. Your growth comes when you stay flexible — when plans change, you adjust calmly and keep going." },
  5: { naam: "The Free Spirit", gun: "A quick mind, good with people, business sense, love of new experiences.", dhyan: "Restlessness, rushing, taking too much risk, not settling down.", kaam: "Trading, sales, travel, media, business, communication.", tip: "Pause and think before a big decision.",
    about: "If 5 is your number, you are quick, curious and love freedom. You enjoy travel, new people and new ideas, and you get bored doing the same thing every day. The good thing about this number is adaptability: you spot chances fast and can handle change better than most people. You match best with work that is lively and full of variety, like business, sales or trading. Your growth comes from self-control — think before big decisions and set limits on risk." },
  6: { naam: "The Nurturer", gun: "Love, responsibility, caring for family, a love of beauty and art.", dhyan: "Interfering too much, perfectionism, forgetting yourself while helping others.", kaam: "Design, hospitality, healthcare, teaching, luxury products.", tip: "Look after yourself as well as others.",
    about: "If 6 is your number, you are loving, responsible and family-minded. You take care of the people around you and you like your home and surroundings to be beautiful. The good thing about this number is trust: people feel safe with you, and you make any place feel like home. You match best with work that helps, teaches or serves others. Your growth comes when you care for yourself too, and let others carry their own responsibilities." },
  7: { naam: "The Seeker", gun: "Deep thinking, research, intuition, spirituality, knowledge.", dhyan: "Loneliness, suspicion, keeping away from people.", kaam: "Research, analysis, technology, spiritual work, writing.", tip: "Learn to trust people and share what you think.",
    about: "If 7 is your number, you are a deep thinker who likes to understand how things really work. You enjoy reading, research and quiet time, and your gut feeling is often right. The good thing about this number is wisdom: you see what others miss and you can become an expert in your field. You match best with work that needs study, analysis or careful thought. Your growth comes when you open up to people and share what you know." },
  8: { naam: "The Achiever", gun: "Results from hard work, handling money and power, patience, thinking big.", dhyan: "Results that come late, stress, heavy workload, being too harsh.", kaam: "Finance, law, real estate, large organisations, business.", tip: "Be patient and don't take shortcuts — 8 gives slowly but surely.",
    about: "If 8 is your number, you are ambitious, practical and good with money and power. You think big and you are ready to work hard for long-term success. The good thing about this number is strength: you can manage large responsibilities, and your results grow bigger with time. You match best with business, finance and leadership roles. Your growth comes from patience and kindness — success comes slowly but surely, and people work best for a fair boss." },
  9: { naam: "The Humanitarian", gun: "Courage, energy, kindness, helping others, a big heart.", dhyan: "Anger, rushing, quarrels.", kaam: "Army or police, sports, social work, medicine, leadership.", tip: "Turn your anger into energy for work.",
    about: "If 9 is your number, you are brave, energetic and kind-hearted. You care about the bigger picture and you want to help others and make things better. The good thing about this number is a big heart with real courage: you stand up for people, and others are inspired by your energy. You match best with work that serves others or needs bold action, like leadership, sports, medicine or social work. Your growth comes when you control anger and rush — calm energy makes you unstoppable." },
  11: { naam: "Master 11 — The Intuitive", gun: "A higher form of 2: strong intuition, inspiring others, showing them the way.", dhyan: "Nervous tension, overthinking.", kaam: "Guidance, teaching, healing, creative work.", tip: "Trust your inner voice, but keep your feet on the ground.",
    about: "If 11 is your number, you have the gentle nature of 2 with extra-strong intuition. You often sense things before they happen and you can inspire others just by being yourself. The good thing about this number is vision: you can guide people and bring new ideas into the world. You match best with teaching, guiding, healing or creative work. Your growth comes when you stay calm and grounded instead of overthinking." },
  22: { naam: "Master 22 — The Master Builder", gun: "A higher form of 4: turning big dreams into reality.", dhyan: "Too much pressure and responsibility.", kaam: "Big projects, institutions, large businesses.", tip: "Break a big goal into small steps.",
    about: "If 22 is your number, you have the hard-working nature of 4 with very big dreams. You can plan large projects and actually build them in the real world. The good thing about this number is the power to create something that lasts and helps many people. You match best with big projects, organisations and long-term goals. Your growth comes when you break huge goals into small daily steps and don't carry all the pressure alone." },
  33: { naam: "Master 33 — The Master Teacher", gun: "A higher form of 6: service, teaching, healing.", dhyan: "Living for everyone else and forgetting yourself.", kaam: "Teaching, healing, social service.", tip: "Serve others, but keep your own limits.",
    about: "If 33 is your number, you have the caring nature of 6 at a higher level. You want to teach, heal and help people grow, and others trust you deeply. The good thing about this number is pure kindness with the strength to guide others. You match best with teaching, healing and service. Your growth comes when you keep healthy limits so that helping others does not drain you." },
};

export const MATCH_HI: Record<"friendly" | "neutral" | "challenging", string> = { friendly: "friendly (good match)", neutral: "neutral (neither good nor bad)", challenging: "challenging (needs effort)" };
export const KARMIC_HI: Record<number, { short: string; kya: string }> = {
  13: { short: "the lesson of hard work", kya: "no shortcuts; success comes only from steady effort" },
  14: { short: "the lesson of self-control", kya: "avoid rushing and big risks; keep limits in everything" },
  16: { short: "the lesson of pride", kya: "stay humble and don't panic at sudden changes" },
  19: { short: "the lesson of doing everything alone", kya: "learn to accept help and listen to others" },
};

export const CYCLE_HI: Record<number, { naam: string; text: string; karein: string; bachein: string; about?: string }> = {
  1: { naam: "New beginnings", text: "A time to start new work and a new direction.", karein: "Make a plan, take the first step, grab new chances.", bachein: "Getting stuck in old things.",
    about: "A 1 period is a fresh start. Think of it like the first day of a new school year: everything feels new and full of possibility. This is the best time to begin a project, set new goals or take a new direction. What you start now can grow over the next nine years, so start with care. The good thing about this time is energy and confidence — doors open more easily when you step forward." },
  2: { naam: "Patience and partnership", text: "A time of slow progress, partnerships and relationships.", karein: "Cooperate, build relationships, be patient.", bachein: "Rushing and forcing things.",
    about: "A 2 period is slow and gentle. Things grow quietly, like seeds under the soil, so results may take time. This is the time to build relationships, work with partners and be patient. The good thing about this time is support: people are more willing to help you, and teamwork brings better results than working alone. Stay calm and don't force things." },
  3: { naam: "Joy and expression", text: "Creativity, social life and conversation grow.", karein: "Learn, share, build your network.", bachein: "Wasteful spending and scattered energy.",
    about: "A 3 period is bright and social. You feel like talking, meeting people and creating new things. This is the time to learn, share your ideas and enjoy life a little more. The good thing about this time is creativity and happiness: your ideas flow easily and people notice you. Just keep an eye on spending and don't spread yourself too thin." },
  4: { naam: "Hard work and foundations", text: "A time for hard work, systems and discipline.", karein: "Build a strong base; take care of health and money.", bachein: "Shortcuts and carelessness.",
    about: "A 4 period is a time for hard work. It can feel slow or tiring, but every effort you make now builds a strong base for the future. This is the time to organise your life, look after your health and manage money carefully. The good thing about this time is solid progress: what you build now will last. Stay disciplined and avoid shortcuts." },
  5: { naam: "Change and freedom", text: "Travel, new chances and surprises.", karein: "Try new experiences, accept change.", bachein: "Big decisions made without thinking.",
    about: "A 5 period brings change and movement. Plans may shift, new chances may appear suddenly, and you may travel or meet new people. This is the time to stay open and flexible. The good thing about this time is freedom and fresh experiences — life feels exciting. Just think before big decisions and don't take careless risks." },
  6: { naam: "Home and responsibility", text: "Family, relationships and service.", karein: "Spend time with your family.", bachein: "Carrying every burden alone.",
    about: "A 6 period is about home, family and responsibility. People close to you may need your time and care. This is the time to improve your home, strengthen relationships and help others. The good thing about this time is love and harmony: relationships can grow deeper and life feels more settled. Just don't try to carry everyone's load alone." },
  7: { naam: "Reflection and learning", text: "A time to look inward, study and rest.", karein: "Study, research, plan, look after your health.", bachein: "Forcing things to happen.",
    about: "A 7 period is a quieter time to look inward. You may feel like reading, learning, planning or simply resting. This is the time to understand yourself better and think about what you really want. The good thing about this time is clarity and wisdom — answers come when you slow down. Avoid forcing big outside results; focus on learning and health." },
  8: { naam: "Money and power", text: "Career, business and the results of hard work.", karein: "Make big money decisions carefully.", bachein: "Greed and ego.",
    about: "An 8 period is about money, career and results. The hard work you did earlier can now start paying off. This is the time for big financial and career decisions, made carefully. The good thing about this time is power and reward: you can achieve a lot and move up. Stay honest and avoid greed or ego." },
  9: { naam: "Finishing and letting go", text: "A time to close old chapters and clear out.", karein: "Finish pending work, let go of what no longer helps, give to others.", bachein: "Starting a big new project (wait for next year, a 1 year).",
    about: "A 9 period is the end of a cycle. It is a time to finish old work, clear out what you no longer need and let go of the past. This is the time to complete things, forgive and give to others. The good thing about this time is freedom: by clearing space now, you get ready for a fresh start in the next 1 period. Wait to begin big new projects until then." },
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
          <button type="button" className="nm-modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="nm-modal-body">
          <section><h4>What is it?</h4><p>{e.what}</p></section>
          {(g.work || e.how) && (
            <section>
              <h4>{g.work ? "How your number was worked out" : "How it is worked out"}</h4>
              {g.work && <p className="nm-work">{g.work}</p>}
              {e.how && <p className="muted">{e.how}</p>}
            </section>
          )}
          {num && (
            <section>
              <h4>What {n} means — {num.naam}</h4>
              {base != null && base <= 9 && <p className="muted small">Planet: {PLANET[base]} · Lucky days: {LUCKY[base].days} · Colours: {LUCKY[base].colours}</p>}
              {num.about && (
                <div className="nm-about">
                  <h5>Your personality with {n}</h5>
                  <p>{num.about}</p>
                </div>
              )}
              <dl className="nm-dl">
                <dt>Strengths</dt><dd>{num.gun}</dd>
                <dt>Watch out for</dt><dd>{num.dhyan}</dd>
                <dt>Work that suits you</dt><dd>{num.kaam}</dd>
                <dt>Tip</dt><dd>{num.tip}</dd>
              </dl>
            </section>
          )}
          {num && n != null && (
            <section>
              <h4>Your affirmations and plan</h4>
              <PlanBlock n={n} />
            </section>
          )}
          {cyc && (
            <section>
              <h4>{n} — {cyc.naam}</h4>
              {cyc.about ? (
                <div className="nm-about">
                  <h5>What this time means for you</h5>
                  <p>{cyc.about}</p>
                </div>
              ) : <p>{cyc.text}</p>}
              <dl className="nm-dl">
                <dt>Do</dt><dd>{cyc.karein}</dd>
                <dt>Avoid</dt><dd>{cyc.bachein}</dd>
              </dl>
            </section>
          )}
          {e.more && e.more.length > 0 && (
            <section>
              <h4>In more detail</h4>
              <ul className="nm-steps">{e.more.map((m) => <li key={m}>{m}</li>)}</ul>
            </section>
          )}
          {g.extra && <section><p>{g.extra}</p></section>}
          {e.read && <section><h4>How to read it</h4><p>{e.read}</p></section>}
        </div>
      </div>
    </div>
  );
}

/** A small "?" beside a heading: opens the guide window for that section. */
export function Help({ id }: { id: keyof typeof GUIDE; inline?: boolean }) {
  const open = useGuide();
  return (
    <button type="button" className="nm-help" aria-label={`What is ${GUIDE[id].title}?`} title="What is this?"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); open({ id, kind: "plain" }); }}>?</button>
  );
}

export const TAB_INTRO: Record<string, string> = {
  core: "Your main numbers — from your date of birth and name. Start with the Life Path; it is the most important. Tap any number to open its guide.",
  cycles: "What this year, this month and today are like for you. 1 = start, 9 = finish. Tap a number to see what it means.",
  stages: "The big stages of your life — the opportunity and the lesson of each one.",
  loshu: "Your date of birth on a 3×3 grid — which qualities are strong in you and which are weak. Tap any box.",
  match: "Compare your numbers with someone else's.",
  market: "You and the market: your best numbers, today, and which stocks match your numerology.",
};

const STEPS_KEY = "scanner.numerology.introHidden";
/** First-visit "how to use" box; can be hidden and brought back. */
export function StartGuide() {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(STEPS_KEY) === "1"; } catch { return false; } });
  const set = (v: boolean) => { setHidden(v); try { localStorage.setItem(STEPS_KEY, v ? "1" : "0"); } catch { /* storage blocked */ } };
  if (hidden) return <button type="button" className="nm-guide-show" onClick={() => set(false)}>How to use this page</button>;
  return (
    <section className="nm-start">
      <div className="nm-start-head">
        <b>How to use this page</b>
        <button type="button" className="nm-start-close" onClick={() => set(true)} aria-label="Hide the guide">Got it</button>
      </div>
      <ol>
        <li><b>Fill in below</b> — your full name and date of birth.</li>
        <li><b>Open a tab</b> — first <i>My numbers</i>, then <i>Year · month · day</i>, then <i>Market</i>.</li>
        <li><b>Tap any number</b> — its full guide opens: what it is, how your number was worked out, and what it means.</li>
      </ol>
      <p className="muted small">Every number is from 1 to 9 (11, 22 and 33 are special "master" numbers). What you type stays only on this device.</p>
    </section>
  );
}

// ---- affirmation & action plan per number (2026-12-16, owner: "1 number wale me ego ki dikkat hoti hai toh hamare
// according kya kare") --------------------------------------------------------------------------------------------
export const PLAN_HI: Record<number, { dikkat: string; affirm: string[]; plan: string[]; trade: string }> = {
  1: { dikkat: "Ego and stubbornness", affirm: ["I listen, I learn, and I take everyone along with me.", "My strength grows with my team.", "Admitting a mistake is not weakness; it takes courage."],
    plan: ["Every day, listen to at least one person fully without interrupting.", "Once a day, sincerely say \"thank you\" or \"you are right\".", "Before a big decision, always get a second opinion.", "Each week, let someone else lead one task."],
    trade: "Don't be stubborn about your view — use a stop-loss, and accept it when the market goes against you." },
  2: { dikkat: "Being too emotional and slow to decide", affirm: ["I am calm and I trust my decisions.", "My feelings are a strength, not a weakness.", "I speak kindly but clearly."],
    plan: ["Set a time limit for every decision.", "Write for 10 minutes a day to clear your mind.", "Practise saying \"no\" once a week.", "Sit quietly for 5 minutes each morning and focus on your breathing."],
    trade: "Write your plan first, then trade — don't change a position out of fear or hope." },
  3: { dikkat: "Scattered energy and wasteful spending", affirm: ["I finish one thing at a time.", "My creativity flows in the right direction.", "I spend wisely."],
    plan: ["Each morning, write down 3 important tasks and do them first.", "Write down what you spend every day.", "Fix a time limit for your phone and social media.", "Each week, finish one pending task completely."],
    trade: "Fewer stocks, more focus — keep a short watchlist and stick to it." },
  4: { dikkat: "Being rigid and worrying", affirm: ["I accept change calmly.", "My hard work will pay off at the right time.", "I make room for rest as well as work."],
    plan: ["Walk or exercise for 20 minutes every day.", "Try something new once a week.", "Put breaks on your to-do list.", "Aim for \"done\" instead of \"perfect\"."],
    trade: "When the market changes, change your plan too — don't hold on to an old view." },
  5: { dikkat: "Rushing and taking too much risk", affirm: ["I pause, I think, then I act.", "Freedom with discipline is my strength.", "I don't chase every chance, only the right one."],
    plan: ["Follow a 24-hour rule for big decisions.", "Keep fixed times for sleeping and waking up.", "Start something new only after finishing the old.", "Set a limit for spending and for risk."],
    trade: "Avoid overtrading — decide your maximum trades per day and the risk per trade in advance." },
  6: { dikkat: "Carrying everyone's burden and perfectionism", affirm: ["I care for others, and for myself too.", "Not everything has to be perfect.", "I help, but I don't carry everyone's load."],
    plan: ["Keep 30 minutes a day just for yourself.", "Let others take their own responsibilities.", "Give one day a week to your hobby.", "Learn to say \"no\" without feeling guilty."],
    trade: "Don't trade on other people's tips — follow your own system." },
  7: { dikkat: "Loneliness and suspicion", affirm: ["I trust people and speak openly.", "My knowledge grows when I share it.", "I can stay calm and still stay connected."],
    plan: ["Meet friends or family twice a week.", "Spend 15 minutes a day on meditation or reading.", "Share your thoughts with at least one person.", "Set a time limit for thinking, then act."],
    trade: "Don't miss chances by over-analysing — when you get a signal, act according to your plan." },
  8: { dikkat: "Stress, slow results and harshness", affirm: ["I work with patience; my success is certain.", "Money comes to me in the right way.", "I make time for family and health as well as work."],
    plan: ["Write a long-term plan for the next 1 to 3 years.", "Exercise every day.", "Take one day off work each week.", "Speak to people gently."],
    trade: "Think long term — don't break your system out of fear of a small loss." },
  9: { dikkat: "Anger and rushing", affirm: ["I stay calm and make the right decision.", "My energy goes in the right direction.", "I forgive and move on."],
    plan: ["When angry, count to 10 before you speak.", "Exercise or play a sport every day.", "Give or help others in some way every month.", "Practise letting go of old issues."],
    trade: "Never take a revenge trade after a loss — stop trading for that day." },
};
/** 11, 22, 33 use the plan of 2, 4, 6. */
export const planFor = (n: number) => PLAN_HI[n > 9 ? ({ 11: 2, 22: 4, 33: 6 } as Record<number, number>)[n] ?? 9 : n];

export function PlanBlock({ n }: { n: number }) {
  const p = planFor(n);
  return (
    <div className="nm-plan">
      <p><b>What to watch:</b> {p.dikkat}</p>
      <div className="nm-plan-grid">
        <div>
          <h5>Affirmations (say them every morning and evening)</h5>
          <ul className="nm-affirm">{p.affirm.map((a) => <li key={a}>“{a}”</li>)}</ul>
        </div>
        <div>
          <h5>Daily plan</h5>
          <ul className="nm-steps">{p.plan.map((a) => <li key={a}>{a}</li>)}</ul>
        </div>
      </div>
      <p className="nm-trade"><b>In trading:</b> {p.trade}</p>
    </div>
  );
}
