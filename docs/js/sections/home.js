//the intro page people see first: the question, 4 key findings, and a map of the dashboard
//it always uses all 731 days and all riders, so the findings dont change with the filters
import { DATA, hourlyAverage, mean } from "../data.js";
import { fhour, fint, fpct, fspct } from "../format.js";
import { DISRUPTED } from "../settings.js";
import { go } from "../state.js";
import { corr } from "../stats.js";

//every part of the dashboard: [view, badge, name, what you get from it]
const MAP = [
  ["overview", "◉", "Overview", "The headline numbers and every day of 2011–2012 on one chart. Click any day to see what happened."],
  ["when", "1", "When do people ride?", "The hours and days that are busiest, so bikes are where riders are at the right time."],
  ["disrupt", "2", "What throws it off?", "The storms and holidays that wiped out demand, and how far below normal they fell."],
  ["riders", "3", "Who's riding?", "Members who commute vs casual riders out for fun, and when each group rides."],
  ["analysis", "4", "Digging into the data", "Eight questions a manager would ask, each answered with charts and plain-language notes."],
  ["models", "5", "Forecasting demand", "Plan any day: pick the weather and see expected rentals hour by hour, and what moves demand most."],
  ["plan", "✓", "What to do", "Six actions for the operations team, each backed by the evidence in this dashboard."],
];

export function render(v, el) {
  const days = DATA.days;
  //when: the busiest hour on working days (and the morning peak), and the quietest hour overall
  const work = hourlyAverage(days.filter((d) => d.day_type === "Working day"), "cnt");
  const peak = work.indexOf(Math.max(...work)), morning = work.indexOf(Math.max(...work.slice(0, 12)));
  const all = hourlyAverage(days, "cnt"), quiet = all.indexOf(Math.min(...all));
  //weather: rain or snow vs clear days, and how closely temperature goes with rentals
  const avg = (w) => mean(days.filter((d) => d.weather === w), (d) => d.cnt);
  const rain = avg("Rain/snow") / avg("Clear") - 1;
  const r = corr(days.map((d) => d.temp_f), days.map((d) => d.cnt));
  //disruptions: days far below what the model expected
  const disrupted = days.filter((d) => d.cnt / d.expected_cnt - 1 <= DISRUPTED).length;
  //riders: share of rentals by registered members
  const reg = days.reduce((s, d) => s + d.registered, 0) / days.reduce((s, d) => s + d.cnt, 0);

  const finding = (big, label, text, view, lab, link) => `<div class="find">
    <span class="kpi-l">${label}</span><span class="kpi-v">${big}</span><p>${text}</p>
    <button class="link" data-go="${view}"${lab ? ` data-lab="${lab}"` : ""}>${link} →</button></div>`;

  el.innerHTML = `<div class="hero">
      <div class="sec-k">ASCI 2000 final project · Adam Garantche</div>
      <h1 class="hero-h">When and why do people rent bikes?</h1>
      <p class="hero-p">An interactive look at <b>731 days and 17,379 hours</b> of Capital Bikeshare rentals in Washington, D.C. (2011–2012),
      to help a bike-share operator plan bikes, staff and maintenance around the times and conditions that drive demand.</p>
      <div class="question"><b>The question:</b> how are the time of day, the season, the weather and the type of day related to the number
      of bike rentals, and how do casual and registered riders differ?</div>
      <div class="hero-btns"><button class="btn primary" data-go="overview">Start with the overview →</button>
        <button class="btn" data-go="plan">Skip to what to do</button></div>
    </div>

    <div class="over">Four things the data told me</div>
    <div class="finds">
      ${finding(fhour(peak), "the rush is real", `The busiest hour on working days, with a second commuter peak at ${fhour(morning)}. The quietest time is around
        ${fhour(quiet)}, with about ${fint(all[quiet])} rentals an hour.`, "when", null, "When do people ride?")}
      ${finding(fspct(rain), "rain ruins everything", `Rain or snow days have ${fpct(Math.abs(rain))} fewer rentals than clear days, and warmer days are busier
        (r = +${r.toFixed(2)}).`, "analysis", 4, "Does weather move demand?")}
      ${finding(disrupted, "days that went sideways", "days fell more than 50% below what the model expected for their weather, mostly storms like Hurricane Sandy and holidays.",
        "disrupt", null, "What throws it off?")}
      ${finding(fpct(reg), "mostly commuters", "of rentals are by registered members, who ride at commute times. Casual riders come out on warm weekend afternoons.",
        "riders", null, "Who's riding?")}
    </div>

    <div class="card">
      <p class="sub">How to read this dashboard</p>
      <p class="note">Each part answers one question. Go in order for the full story, or jump to what you need.</p>
      <div class="lab-grid">${MAP.map(([view, badge, name, what]) => `<button class="lab-card" data-go="${view}">
        <span class="pill">${badge}</span><b>${name}</b><small>${what}</small></button>`).join("")}</div>
    </div>`;
  el.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go, b.dataset.lab ? +b.dataset.lab : null)));
  return Promise.resolve();
}
