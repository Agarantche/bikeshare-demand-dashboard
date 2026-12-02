//what to do: the action plan for the operations team, each action with the number behind it and a link to the evidence
//it always uses all 731 days and all riders (like the home page), plus the forecast scenarios from forecast.py
import { DATA, hourlyAverage, loadExtra, mean } from "../data.js";
import { fhour, fint, fpct, section } from "../format.js";
import { DISRUPTED } from "../settings.js";
import { go } from "../state.js";
import { percentile } from "../stats.js";

export async function render(v, el) {
  let F = null;
  try { F = await loadExtra("forecast"); } catch (e) { /*the weather numbers fall back to the raw averages*/ }
  const days = DATA.days;
  const sum = (list, col) => list.reduce((s, d) => s + d[col], 0);

  //1. commute peaks on working days
  const workDays = days.filter((d) => d.day_type === "Working day");
  const work = hourlyAverage(workDays, "cnt");
  const peakIn = (arr, from, to) => { let h = from; for (let i = from; i < to; i++) if (arr[i] > arr[h]) h = i; return h; };
  const am = peakIn(work, 0, 12), pm = peakIn(work, 12, 24);

  //2. the quietest 3 hours in a row, over all days
  const all = hourlyAverage(days, "cnt");
  let q = 0;
  for (let h = 1; h < 22; h++) if (all[h] + all[h + 1] + all[h + 2] < all[q] + all[q + 1] + all[q + 2]) q = h;
  const quietRate = (all[q] + all[q + 1] + all[q + 2]) / 3;
  const busyRate = mean(work.slice(7, 20));

  //3. weather, from the forecast scenarios (one change at a time from a clear 70°F day)
  const scen = (start) => F && F.scenarios.find((s) => s.name.startsWith(start));
  const cut = (s) => (s ? 1 - s.combined / F.scenarios[0].combined : null);
  const avgOf = (w) => mean(days.filter((d) => d.weather === w), (d) => d.cnt);
  const rain = cut(scen("Rain")) ?? 1 - avgOf("Rain/snow") / avgOf("Clear");
  const cold = cut(scen("45°F")), hot = cut(scen("90°F"));

  //4. weekends: one midday peak, and more casual riders
  const offDays = days.filter((d) => d.day_type !== "Working day");
  const off = hourlyAverage(offDays, "cnt");
  const offPeak = peakIn(off, 0, 24);
  const casualOff = sum(offDays, "casual") / sum(offDays, "cnt"), casualWork = sum(workDays, "casual") / sum(workDays, "cnt");

  //5. busy days and growth
  const y12 = days.filter((d) => d.year === 2012).map((d) => d.cnt);
  const p90 = percentile(y12, 90), avg12 = mean(y12);
  const growth = sum(days.filter((d) => d.year === 2012), "cnt") / sum(days.filter((d) => d.year === 2011), "cnt") - 1;

  //6. days that went sideways
  const sideways = days.filter((d) => d.cnt / d.expected_cnt - 1 <= DISRUPTED);
  const storms = sideways.filter((d) => /Hurricane|Snowstorm/.test(d.event || "")).length;

  //[the number, what it means, the action, why, [button text, view, lab]]
  const ACTIONS = [
    [fhour(pm), `the busiest hour on working days (${fint(work[pm])} rentals an hour)`,
      "Have bikes in place before the commute",
      `Working days have two rushes: about ${fint(work[am])} rentals an hour at ${fhour(am)} and ${fint(work[pm])} at ${fhour(pm)}. Finish overnight
       rebalancing by ${fhour(am - 1)}, and do a second round by ${fhour(pm - 2)} so the stations people leave work from are full.`,
      "Riders who find an empty dock at rush hour are the ones you lose.", ["When do people ride?", "when"]],
    [`${fhour(q)}–${fhour(q + 3)}`, `the quietest stretch of the day (about ${fint(quietRate)} rentals an hour)`,
      "Do repairs when nobody is riding",
      `Schedule maintenance between ${fhour(q)} and ${fhour(q + 3)}, when demand is about ${fpct(quietRate / busyRate)} of a normal daytime hour on working days.
       Save the bigger jobs, like taking bikes off the street, for the cold and rainy days the forecast marks as quiet.`,
      "Bikes taken out of service when no one is riding cost nothing in lost rentals.", ["When do people ride?", "when"]],
    [`−${fpct(rain)}`, "rentals on a rainy or snowy day, from the forecast",
      "Plan crews from the weather forecast",
      `Rain on its own cuts a day's rentals by about ${fpct(rain)}${cold != null ? `, a cold snap (45°F instead of 70°F) by ${fpct(cold)}, and a 90°F heat wave by ${fpct(hot)}` : ""}.
       Check the forecast the day before, run it through the day planner, and move crews from rebalancing to repairs when the weather turns.`,
      "Weather is the biggest day-to-day swing in demand, and it is known a day ahead.", ["Plan a day", "models"]],
    [fhour(offPeak), `the busiest hour on weekends and holidays (${fint(off[offPeak])} rentals an hour)`,
      "Run weekends on a different schedule",
      `Days off have no morning rush: demand builds to one peak around ${fhour(offPeak)}. Start weekend crews later and stock leisure areas. Casual riders
       make up ${fpct(casualOff)} of weekend rentals (vs ${fpct(casualWork)} on working days), so weekends are also the best time to sell memberships.`,
      "Using the weekday schedule on weekends puts crews out when no one is riding.", ["Who's riding?", "riders"]],
    [fint(p90), `rentals on the busiest 10% of days in 2012 (the average was ${fint(avg12)})`,
      "Size the fleet for busy days, not average ones",
      `Plan bikes and docks for warm-weather peaks, not the average day, and leave room to grow: total rentals rose ${fpct(growth)} from 2011 to 2012.`,
      "A fleet sized for the average day runs short on exactly the days with the most riders.", ["Overview", "overview"]],
    [String(sideways.length), `days fell more than 50% below what the model expected (${storms} of them during big storms)`,
      "Expect a few days to go sideways",
      `Hurricanes, snowstorms and holidays can wipe out more than half a day's rentals. When a big storm is forecast, pull back on rebalancing,
       secure the bikes, and don't read the drop as lost riders: demand comes back with the weather.`,
      "Knowing these days are one-offs keeps them from skewing plans for normal days.", ["What throws it off?", "disrupt"]],
  ];

  el.innerHTML = section("The plan", "What to do", "sec-plan",
    "Six actions for the operations team, each backed by the data. The number on the right is the evidence; the button opens the page behind it.") +
    `<div class="acts">${ACTIONS.map(([big, meaning, title, what, why, [link, view]], i) => `<div class="card act">
        <span class="act-n">${i + 1}</span>
        <div class="act-body"><h3 class="h3">${title}</h3><p>${what}</p><p class="note"><b>Why it matters:</b> ${why}</p>
          <button class="link" data-go="${view}">${link} →</button></div>
        <div class="act-k"><span class="kpi-v">${big}</span><span class="kpi-l">${meaning}</span></div>
      </div>`).join("")}</div>
    <p class="note">These come from two years of one city's data (Washington, D.C., 2011–2012). They show patterns, not proof of cause, and the exact numbers
      should be updated with recent data before they are used to set budgets.</p>`;
  el.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
}
