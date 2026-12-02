//section 5: forecasting demand. a day planner, what the models learned, and how far to trust the forecast
//the numbers come from compare_models.py (data/models.json) and forecast.py (data/forecast.json), they dont change with the filters
import { draw, hand, hourLines } from "../charts.js";
import { DATA, loadExtra, mean } from "../data.js";
import { barList, esc, fdate, fhour, fint, fpct, fspct, head, legend, section, table } from "../format.js";
import { C } from "../theme.js";

//on a phone the charts get shorter labels and fewer notes so they still fit their card
const narrow = (box) => box.clientWidth < 520;
const DAY_TYPES = ["Working day", "Weekend"], WEATHERS = ["Clear", "Mist/cloudy", "Rain/snow"];
const SHORT = { "Random forest": "Random forest", "LightGBM, split by rider type": "LightGBM", "XGBoost, split by rider type": "XGBoost" };

//what the day planner shows, kept while the page is open (month 1-12, type of day, weather, temperature)
const pick = { m: 5, dt: "Working day", w: "Clear", t: null };

export async function render(v, el) {
  let R, F;
  try { [R, F] = await Promise.all([loadExtra("models"), loadExtra("forecast")]); } catch (e) {
    el.innerHTML = `<div class="warn">Couldn't load the forecast (data/models.json and data/forecast.json). Run <b>python compare_models.py</b> and then <b>python forecast.py</b>.</div>`;
    return;
  }
  const comb = R.models.find((m) => m.name === R.combined);
  const base = R.models.find((m) => m.family === "Baseline");
  const bestSingle = R.models.filter((m) => m.family !== "Combined" && m.family !== "Baseline").sort((a, b) => a.rmse_test - b.rmse_test)[0];
  const pctLess = (a, b) => Math.round((1 - a / b) * 100);
  //the one-change-at-a-time scenarios, each compared with the starting day
  const start = F.scenarios[0];
  const change = (s) => s.combined / start.combined - 1;
  const rainS = F.scenarios.find((s) => s.name.startsWith("Rain"));
  //the raw gap between rain and clear days, which also includes that rainy days tend to be cold winter days
  const avgOf = (w) => mean(DATA.days.filter((d) => d.weather === w), (d) => d.cnt);
  const rawRain = avgOf("Rain/snow") / avgOf("Clear") - 1;
  //temperature curve: how much 10 degrees adds between 35 and 75°F, where the curve peaks, and what heat costs
  const at = (t) => F.temp_curve.reduce((a, b) => (Math.abs(b.temp_f - t) < Math.abs(a.temp_f - t) ? b : a));
  const top = F.temp_curve.reduce((a, b) => (b.pred > a.pred ? b : a));
  const per10 = (at(75).pred - at(35).pred) / 4;
  const shortfall = R.time_days.reduce((s, d) => s + d.actual - d.pred, 0) / R.time_days.length;

  el.innerHTML = section(5, "Forecasting demand", "sec-models",
    `To plan ahead, I tested ten kinds of models on two years of days and combined three of the best into <b>one forecast</b>. It usually lands within
     about <b>${fint(comb.rmse_test)} rentals</b> of the real day. Use it to plan a day, to see what moves demand, and to judge how far to trust it.`, "forecasting") +

    //---------- the day planner ----------
    `<div class="card">${head("Plan a day", "Pick a day and the weather forecast. The forecast is for 2012 rider levels, the most recent year in the data.")}
      <div class="ctl">
        <span class="ctl-g"><span class="ctl-l">Month</span><select class="sel" id="p-m" aria-label="Month">${F.months.map((name, i) =>
          `<option value="${i + 1}"${i + 1 === pick.m ? " selected" : ""}>${name}</option>`).join("")}</select></span>
        <span class="ctl-g"><span class="ctl-l">Day</span><span class="seg" role="group" aria-label="Day">${DAY_TYPES.map((d) =>
          `<button data-p="dt" data-v="${d}">${d}</button>`).join("")}</span></span>
        <span class="ctl-g"><span class="ctl-l">Weather</span><span class="seg" role="group" aria-label="Weather">${WEATHERS.map((w) =>
          `<button data-p="w" data-v="${w}">${w === "Rain/snow" ? "Rain or snow" : w === "Mist/cloudy" ? "Misty or cloudy" : w}</button>`).join("")}</span></span>
        <span class="ctl-g"><span class="ctl-l">Temperature</span><input type="range" id="p-t" class="range" step="5" aria-label="Temperature">
          <b id="p-tv" class="range-v"></b></span>
      </div>
      <div class="grid12">
        <div id="p-out"></div>
        <div><div class="h4" style="font-size:15px">Expected rentals, hour by hour</div><div class="chart" id="p-hours" style="min-height:240px"></div>
          <p class="note">The day's forecast spread over the hours the way days like this one usually go.</p></div>
      </div>
      <div class="todo" id="p-todo"></div>
    </div>` +

    //---------- what the models learned ----------
    `<div class="over">What the models learned</div>
    <div class="grid2">
      <div class="card">${head("Temperature: warmer is busier, up to a point", "Forecast for an average 2012 day if every day had the same temperature.")}
        <div class="chart" id="m-temp" style="min-height:260px"></div>
        <p class="note">Each 10°F warmer adds about <b>${fint(per10)} rentals a day</b> between 35°F and 75°F. Demand peaks around <b>${Math.round(top.temp_f)}°F</b>,
          then the heat starts to cost riders: a ${Math.round(at(95).temp_f)}°F day forecasts ${fint(top.pred - at(95).pred)} fewer rentals than a ${Math.round(top.temp_f)}°F day.</p></div>
      <div class="card">${head("One change at a time", `Starting from ${esc(start.name.charAt(0).toLowerCase() + start.name.slice(1))} (${fint(start.combined)} rentals), what one change does to the forecast.`)}
        <div class="chart" id="m-change" style="min-height:260px"></div>
        <p class="note"><b>Rain on its own costs about ${fpct(Math.abs(change(rainS)))}</b> of the day. The ${fpct(Math.abs(rawRain))} gap on the Home page is bigger
          because rainy days also tend to be cold winter days; the models separate the two.</p></div>
    </div>
    <div class="grid12">
      <div class="card">${head("What the forecast leans on", "How much worse the forecast gets when one input is scrambled (its link to rentals broken).")}
        ${barList(R.importance.map((r, i) => ({ label: r.input, value: r.rmse_up, text: "+" + fint(r.rmse_up), color: i === 0 ? C.ORANGE : C.BLUE })))}
        <p class="note"><b>Temperature</b> and the <b>year</b> matter most: warm days are busier, and 2012 was much busier than 2011 as the system grew.
          Weather situation ranks low only because humidity carries most of the same information.</p></div>
      <div class="card">${head("Three models, one forecast", "Each model's prediction for the scenarios above, and the combined forecast (their average).")}
        <div style="overflow-x:auto">${table(["Scenario", ...R.members.map((n) => SHORT[n] || n), "Combined", "vs start"],
          F.scenarios.map((s, i) => [esc(s.name), ...s.models.map(fint), `<b>${fint(s.combined)}</b>`, i ? fspct(change(s)) : "—"]),
          "Predicted rentals for the day. A Wednesday in 2012 unless the row says otherwise.")}</div>
        <p class="note">Each model learns in its own way (a forest averages hundreds of trees; LightGBM and XGBoost build trees that fix each other's
          mistakes), so they make different errors. Averaging them cancels some of those errors out, which is why the combined forecast beats each one.</p></div>
    </div>` +

    //---------- how far to trust it ----------
    `<div class="over">How far can you trust it?</div>
    <div class="card">${head("Every model, tested on days it never saw", `Typical miss in rentals per day (RMSE) on ${R.split.test} held-out days. Lower is better. Hover a bar for more.`)}
      ${legend([[C.GRAY, "Baseline", "sq"], [C.YELLOW, "Regression", "sq"], [C.AQUA, "Trees", "sq"], [C.BLUE, "Boosting", "sq"], [C.ORANGE, "Combined forecast", "sq"]])}
      <div class="chart" id="m-rank" style="min-height:340px"></div>
      <p class="take">The combined forecast misses a typical day by about <b>${fint(comb.rmse_test)}</b> rentals, ${pctLess(comb.rmse_test, base.rmse_test)}% less than
        guessing the average, and a little better than the best single model (${fint(bestSingle.rmse_test)})</p>
      <p class="note">${fpct(comb.within_rmse)} of the test days landed within ${fint(comb.rmse_test)} rentals of the forecast, which is the "likely range" the day planner shows.
        R² is ${comb.r2_test.toFixed(2)}: the forecast explains ${Math.round(comb.r2_test * 100)}% of the day-to-day ups and downs.</p>
    </div>
    <div class="grid2">
      <div class="card">${head("Forecast vs what really happened", `Each dot is one of the ${R.split.test} test days. Dots on the dashed line were predicted exactly.`)}
        ${legend([[C.RAMP[0], "Clear", "dot"], [C.RAMP[1], "Mist/cloudy", "dot"], [C.RAMP[2], "Rain/snow", "dot"]])}
        <div class="chart" id="m-scatter" style="min-height:320px"></div>
        <p class="note">Most days sit close to the line. The dots far below it are days the forecast expected to be busy that weren't,
          mostly storms and holidays, the same kind of days the "What throws it off?" page picks out.</p></div>
      <div class="card">${head("Can it see the future?", `Trained only on Jan 2011–Jun 2012, then asked to forecast Jul–Dec 2012 (${R.split.time_test} days).`)}
        ${legend([[C.BLUE, "Actual", "ln"], [C.ORANGE, "Forecast", "dash"]])}
        <div class="chart" id="m-time" style="min-height:280px"></div>
        <p class="note">It follows the ups and downs but runs about <b>${fint(shortfall)} rentals a day too low</b>, with a typical miss of ${fint(comb.rmse_time)}.
          Riding kept growing through 2012, past anything the models had seen, so a real forecast needs recent data.</p></div>
    </div>
    <details class="more card" id="m-details"><summary>For analysts: how the models were tested</summary>
      <div class="grid3">
        <div><div class="jot">1. split the days</div><p>A random <b>80%</b> of the 731 days (${R.split.train}) are for training and the other <b>20%</b> (${R.split.test})
          are locked away for testing, with a fixed seed so the split is the same every run.</p></div>
        <div><div class="jot">2. fit each model</div><p>Ten models learn only from the training days, using temperature, humidity, wind, weather, month, weekday,
          working day, holiday and year. Settings were picked in advance. The three models in the combined forecast were chosen with cross-validation on the training days only.</p></div>
        <div><div class="jot">3. score on unseen days</div><p>Each model predicts the test days, and the misses are summed up as the <b>root mean squared error</b>:</p>
          <p class="rmse">RMSE = √ mean((predicted − actual)²)</p>
          <p class="note">The typical miss in rentals per day, where big misses count extra because they are squared.</p></div>
      </div>
      <div class="grid2">
        <div>${head("Training vs test error", "A model that does much better on the days it learned from than on new days has memorized them (overfitting).")}
          ${legend([[C.GRAY, "Training days", "dot"], [C.ORANGE, "Test days", "dot"]])}
          <div class="chart" id="m-fit" style="min-height:330px"></div></div>
        <div>${head("All the results", "MAE is the average miss without squaring; R² is the share of day-to-day variation explained.")}
          <div style="overflow-x:auto">${table(["Model", "Train RMSE", "Test RMSE", "Test MAE", "Test R²", "Future RMSE"],
            [...R.models].sort((a, b) => a.rmse_test - b.rmse_test).map((m) => [m.family === "Combined" ? `<b>${esc(m.name)}</b>` : esc(m.name),
              fint(m.rmse_train), fint(m.rmse_test), fint(m.mae_test), m.r2_test.toFixed(3), fint(m.rmse_time)]),
            `"Future" is the train-on-the-past, test-on-July-to-December-2012 split.`)}</div></div>
      </div>
    </details>`;

  //the planner redraws only itself when a control changes
  const update = () => planner(el, F, comb);
  el.querySelector("#p-m").addEventListener("change", (e) => { pick.m = +e.target.value; pick.t = null; update(); });
  el.querySelectorAll("[data-p]").forEach((b) => b.addEventListener("click", () => { pick[b.dataset.p] = b.dataset.v; update(); }));
  el.querySelector("#p-t").addEventListener("input", (e) => { pick.t = +e.target.value; update(); });
  //the training vs test chart is inside a closed box, so it is drawn the first time the box opens (a closed box has no width)
  let fitDrawn = false;
  el.querySelector("#m-details").addEventListener("toggle", (e) => { if (e.target.open && !fitDrawn) { fitDrawn = true; drawFit(el, R.models); } });

  const ranked = [...R.models].sort((a, b) => a.rmse_test - b.rmse_test);
  return Promise.all([update(), drawTemp(el, F.temp_curve, top), drawChange(el, F.scenarios), drawRank(el, ranked),
    drawScatter(el, R.test_days), drawTime(el, R.time_days)]);
}

//---------- the day planner ----------
function planner(el, F, comb) {
  const [lo, hi, typical] = F.temp_range[pick.m];
  if (pick.t == null || pick.t < lo || pick.t > hi) pick.t = typical; //a new month starts at its usual temperature
  Object.assign(el.querySelector("#p-t"), { min: lo, max: hi, value: pick.t });
  el.querySelector("#p-tv").textContent = `${pick.t}°F`;
  el.querySelectorAll("[data-p]").forEach((b) => b.setAttribute("aria-pressed", String(pick[b.dataset.p] === b.dataset.v)));

  const [total, ...each] = F.planner[`${pick.m}|${pick.dt}|${pick.w}|${pick.t}`];
  const hours = F.shapes[`${pick.dt}|${pick.w}`].map((s) => s * total);
  const normal = F.normal[`${pick.m}|${pick.dt}`];
  const [q1, q2] = F.levels;
  const level = total < q1 ? "quiet" : total > q2 ? "busy" : "normal";
  const spread = Math.max(...each) - Math.min(...each);
  const month = F.months[pick.m - 1];
  const dayName = pick.dt === "Working day" ? "working day" : "weekend day";
  const weatherName = { Clear: "clear", "Mist/cloudy": "misty or cloudy", "Rain/snow": "rainy or snowy" }[pick.w];

  //the peaks: two commute peaks on working days, one midday peak on days off
  const peakIn = (from, to) => { let h = from; for (let i = from; i < to; i++) if (hours[i] > hours[h]) h = i; return h; };
  const am = peakIn(0, 12), pm = peakIn(12, 24), peak = peakIn(0, 24);
  //the quietest 3 hours in a row, for repairs
  const three = (h) => hours[h] + hours[h + 1] + hours[h + 2];
  let q = 0;
  for (let h = 1; h < 22; h++) if (three(h) < three(q)) q = h;

  const [levelName, levelColor] = { busy: ["A busy day", C.ORANGE], normal: ["A normal day", C.BLUE], quiet: ["A quiet day", C.AQUA] }[level];
  el.querySelector("#p-out").innerHTML = `<div class="fc">
      <span class="kpi-l">Forecast for a ${weatherName} ${dayName} in ${month} at ${pick.t}°F</span>
      <span class="kpi-v ring">${fint(total)}</span>
      <span class="fc-s">rentals, likely between <b>${fint(Math.max(0, total - comb.rmse_test))}</b> and <b>${fint(total + comb.rmse_test)}</b></span>
      <span class="fc-level" style="--lv:${levelColor}">${levelName}</span>
      <p class="note">A normal ${month} ${dayName} in 2012 had ${fint(normal)} rentals, so this forecast is <b>${fspct(total / normal - 1)}</b> compared with that.</p>
      <div class="h4" style="font-size:15px;margin-top:6px">What each model said</div>
      ${barList(F.members.map((n, i) => ({ label: SHORT[n] || n, value: each[i], text: fint(each[i]), color: C.BLUE })), Math.max(...each) * 1.05)}
      <p class="note">${spread <= comb.rmse_test / 2 ? `The three models agree within ${fint(spread)} rentals.`
        : `The models disagree by ${fint(spread)} rentals here, usually because there were few days like this to learn from, so treat the number as rough.`}</p>
    </div>`;

  //what to do on a day like this, in plain words
  const todo = [
    { busy: `<b>Expect a busy day.</b> It is in the busiest third of 2012 days (over ${fint(q2)} rentals). Have the full fleet out and the busiest stations topped up early.`,
      normal: `<b>Expect a normal day.</b> It is in the middle third of 2012 days, so standard staffing and rebalancing should cover it.`,
      quiet: `<b>Expect a quiet day.</b> It is in the quietest third of 2012 days (under ${fint(q1)} rentals), a good day to take bikes out for repairs.` }[level],
    pick.dt === "Working day"
      ? `<b>Plan for two rushes:</b> about ${fint(hours[am])} rentals an hour at ${fhour(am)} and ${fint(hours[pm])} at ${fhour(pm)}. Finish rebalancing before
        ${fhour(am - 1)}, and again before ${fhour(pm - 2)}.`
      : `<b>No commute today:</b> demand builds to one peak of about ${fint(hours[peak])} rentals an hour around ${fhour(peak)}. Crews can start later and
        focus on ${fhour(peak - 3)} to ${fhour(Math.min(peak + 3, 23))}.`,
    `<b>Repairs window:</b> ${fhour(q)} to ${fhour(q + 3)} is the quietest stretch, with about ${fint(three(q) / 3)} rentals an hour.`,
    pick.w === "Rain/snow" ? `<b>Rain or snow:</b> riders stay home, so move crews from rebalancing to repairs, and expect demand to bounce back on the next dry day.` : "",
    pick.t >= 85 ? `<b>Hot day:</b> it is past the temperature where demand peaks, so expect fewer riders than on a mild day.` : "",
    pick.t <= 45 ? `<b>Cold day:</b> cold is one of the biggest drags on demand, a good day for bigger maintenance jobs.` : "",
  ].filter(Boolean);
  el.querySelector("#p-todo").innerHTML = `<div class="h4" style="font-size:15px">What to do on a day like this</div><ul>${todo.map((t) => `<li>${t}</li>`).join("")}</ul>`;

  const box = el.querySelector("#p-hours");
  const notes = narrow(box) ? [] : pick.dt === "Working day"
    ? [{ hr: am, value: hours[am], text: "morning rush" }, { hr: pm, value: hours[pm], text: "evening rush" }]
    : [{ hr: peak, value: hours[peak], text: "busiest" }];
  return draw(box, hourLines(hours.map((value, hr) => ({ hr, series: "Expected", value })), { Expected: C.BLUE },
    { height: 220, ymax: Math.max(...hours) * 1.25, notes }));
}

//---------- what the models learned ----------
//the temperature curve with a note at its peak
function drawTemp(el, curve, top) {
  const x = { field: "temp_f", type: "quantitative", title: "Temperature (°F)", scale: { zero: false } };
  const y = { field: "pred", type: "quantitative", title: "Forecast rentals per day", axis: { format: ",.0f", tickCount: 4 }, scale: { zero: true } };
  return draw(el.querySelector("#m-temp"), {
    height: 230, data: { values: curve },
    layer: [
      { mark: { type: "area", color: C.BLUE, opacity: 0.12, interpolate: "monotone" }, encoding: { x, y } },
      { mark: { type: "line", color: C.BLUE, strokeWidth: 2.5, interpolate: "monotone" },
        encoding: { x, y, tooltip: [{ field: "temp_f", title: "Temperature (°F)" }, { field: "pred", title: "Forecast", format: ",.0f" }] } },
      { data: { values: [top] }, mark: { type: "point", filled: true, size: 70, color: C.ORANGE }, encoding: { x, y } },
      { data: { values: [{ ...top, t: "sweet spot" }] }, mark: { type: "text", ...hand(19), dy: -16 }, encoding: { x, y, text: { field: "t" } } },
    ],
  });
}

//bars for how much each change moves the forecast, red for less, green for more
function drawChange(el, scenarios) {
  const box = el.querySelector("#m-change"), small = box.clientWidth < 400; //this card is half width, so only a phone needs shorter labels
  const start = scenarios[0].combined;
  const rows = scenarios.slice(1).map((s) => ({ name: s.name, diff: s.combined - start, pct: s.combined / start - 1, label: fspct(s.combined / start - 1) }));
  const y = { field: "name", type: "nominal", sort: rows.map((r) => r.name), title: null, axis: { labelLimit: small ? 120 : 200, ticks: false, domain: false } };
  const lim = Math.max(...rows.map((r) => Math.abs(r.diff))) * 1.35;
  const x = { field: "diff", type: "quantitative", title: "Change in rentals for the day", axis: { format: "+,.0f", tickCount: 4 }, scale: { domain: [-lim, lim] } };
  return draw(box, {
    height: rows.length * 30, data: { values: rows },
    layer: [
      { mark: { type: "bar", cornerRadiusEnd: 3, height: 16 },
        encoding: { y, x, color: { condition: { test: "datum.diff < 0", value: C.ORANGE }, value: C.AQUA },
          tooltip: [{ field: "name", title: "Change" }, { field: "diff", title: "Rentals", format: "+,.0f" }, { field: "pct", title: "Percent", format: "+.0%" }] } },
      { mark: { type: "text", fontSize: 12, color: C.MUTED, dx: { expr: "datum.diff < 0 ? -5 : 5" }, align: { expr: "datum.diff < 0 ? 'right' : 'left'" } },
        encoding: { y, x, text: { field: "label" } } },
      { data: { values: [{ v: 0 }] }, mark: { type: "rule", color: C.REF }, encoding: { x: { field: "v", type: "quantitative" } } },
    ],
  });
}

//---------- how far to trust it ----------
//one color per kind of model, the combined forecast in the red pen
const familyColor = (m) => ({ Baseline: C.GRAY, Regression: C.YELLOW, Trees: C.AQUA, Boosting: C.BLUE, Combined: C.ORANGE }[m.family]);

//horizontal bars, best at the top, with the number at the end of each bar
function drawRank(el, models) {
  const box = el.querySelector("#m-rank"), small = narrow(box);
  const rows = models.map((m) => ({ ...m, col: familyColor(m), label: fint(m.rmse_test) }));
  const top = Math.max(...models.map((m) => m.rmse_test));
  const y = { field: "name", type: "nominal", sort: models.map((m) => m.name), title: null, axis: { labelLimit: small ? 120 : 240, ticks: false, domain: false } };
  const x = { field: "rmse_test", type: "quantitative", title: small ? "Test RMSE (lower is better)" : "Test RMSE (rentals per day, lower is better)",
    axis: { format: ",.0f", tickCount: small ? 3 : 5 }, scale: { domain: [0, top * (small ? 1.3 : 1.14)], nice: false } }; //room for the number after the longest bar
  return draw(box, {
    height: 310, data: { values: rows },
    layer: [
      { mark: { type: "bar", cornerRadiusEnd: 3, height: 17 },
        encoding: { y, x, color: { field: "col", type: "nominal", scale: null },
          tooltip: [{ field: "name", title: "Model" }, { field: "about", title: "What it is" },
            { field: "rmse_test", title: "Test RMSE", format: ",.0f" }, { field: "rmse_train", title: "Train RMSE", format: ",.0f" },
            { field: "mae_test", title: "Test MAE", format: ",.0f" }, { field: "r2_test", title: "Test R²", format: ".3f" }] } },
      { mark: { type: "text", align: "left", dx: 5, fontSize: 12, color: C.MUTED }, encoding: { y, x, text: { field: "label" } } },
    ],
  });
}

//dumbbells: training error (grey) to test error (red) for each model
function drawFit(el, models) {
  const box = el.querySelector("#m-fit");
  const sorted = [...models].sort((a, b) => a.rmse_test - b.rmse_test);
  const rows = sorted.flatMap((m) => [{ name: m.name, kind: "Training days", value: m.rmse_train }, { name: m.name, kind: "Test days", value: m.rmse_test }]);
  const y = { field: "name", type: "nominal", sort: sorted.map((m) => m.name), title: null, axis: { labelLimit: narrow(box) ? 120 : 190, ticks: false, domain: false } };
  const x = { field: "value", type: "quantitative", title: "RMSE (rentals per day)", axis: { format: ",.0f", tickCount: 4 } };
  return draw(box, {
    height: 310, data: { values: rows },
    layer: [
      { mark: { type: "line", color: C.REF, strokeWidth: 2 }, encoding: { y, x, detail: { field: "name" } } },
      { mark: { type: "point", filled: true, size: 90, opacity: 1 },
        encoding: { y, x, color: { field: "kind", type: "nominal", scale: { domain: ["Training days", "Test days"], range: [C.GRAY, C.ORANGE] }, legend: null },
          tooltip: [{ field: "name", title: "Model" }, { field: "kind", title: "Days" }, { field: "value", title: "RMSE", format: ",.0f" }] } },
    ],
  });
}

//forecast against actual for the test days, with the perfect-prediction line
function drawScatter(el, days) {
  const top = Math.ceil(Math.max(...days.flatMap((d) => [d.actual, d.pred])) / 1000) * 1000;
  const scale = { domain: [0, top], nice: false };
  const rows = days.map((d) => ({ ...d, day: fdate(d.date), miss: d.pred - d.actual }));
  return draw(el.querySelector("#m-scatter"), {
    height: 290,
    layer: [
      { data: { values: [{ v: 0 }, { v: top }] }, mark: { type: "line", color: C.REF, strokeDash: [5, 4] },
        encoding: { x: { field: "v", type: "quantitative", scale }, y: { field: "v", type: "quantitative", scale } } },
      { data: { values: [{ v: top * 0.82, t: "perfect" }] }, mark: { type: "text", ...hand(17), color: C.MUTED, dy: -14, align: "right" },
        encoding: { x: { field: "v", type: "quantitative", scale }, y: { field: "v", type: "quantitative", scale }, text: { field: "t" } } },
      { data: { values: rows }, mark: { type: "circle", size: 46, opacity: 0.85 },
        encoding: {
          x: { field: "actual", type: "quantitative", title: "Actual rentals", scale, axis: { format: ",.0f", tickCount: 4 } },
          y: { field: "pred", type: "quantitative", title: "Forecast rentals", scale, axis: { format: ",.0f", tickCount: 4 } },
          color: { field: "weather", type: "nominal", scale: { domain: WEATHERS, range: C.RAMP }, legend: null },
          tooltip: [{ field: "day", title: "Day" }, { field: "weather", title: "Weather" }, { field: "actual", title: "Actual", format: ",.0f" },
            { field: "pred", title: "Forecast", format: ",.0f" }, { field: "miss", title: "Forecast − actual", format: "+,.0f" }] } },
    ],
  });
}

//the last 6 months of 2012, actual vs what the forecast trained on the past predicted
function drawTime(el, days) {
  const rows = days.flatMap((d) => [{ date: d.date, series: "Actual", value: d.actual }, { date: d.date, series: "Forecast", value: d.pred }]);
  return draw(el.querySelector("#m-time"), {
    height: 250, data: { values: rows },
    mark: { type: "line", strokeWidth: 1.6, interpolate: "monotone" },
    encoding: {
      x: { field: "date", type: "temporal", title: null, axis: { format: "%b", tickCount: 6, grid: false } },
      y: { field: "value", type: "quantitative", title: "Rentals per day", axis: { format: ",.0f", tickCount: 4 } },
      color: { field: "series", type: "nominal", scale: { domain: ["Actual", "Forecast"], range: [C.BLUE, C.ORANGE] }, legend: null },
      strokeDash: { field: "series", type: "nominal", scale: { domain: ["Actual", "Forecast"], range: [[1, 0], [5, 3]] }, legend: null },
      tooltip: [{ field: "date", type: "temporal", title: "Day", format: "%b %-d, %Y" }, { field: "series", title: "Line" }, { field: "value", title: "Rentals", format: ",.0f" }],
    },
  });
}
