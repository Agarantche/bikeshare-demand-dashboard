#uses the combined forecast (from compare_models.py) to answer planning questions, and saves them for the dashboard (docs/data/forecast.json):
#  planner    the forecast for any month, type of day, weather and temperature, plus how a day usually splits across the hours
#  scenarios  a typical day, then one thing changed at a time (rain, cold, a weekend...), with every model's prediction
#  temp_curve what the models learned about temperature: the average 2012 day's forecast at each temperature
#the three models are trained on all 731 days here, since the testing was already done in compare_models.py
#run python forecast.py (about 30 seconds)
import json

import numpy as np
import pandas as pd

from compare_models import COMBINED, features, fit
from prep import load_day, load_hour

WEEKDAY = {"Working day": "Wed", "Weekend": "Sat"}  #the day used for each type of day in the planner
WEATHERS = ["Clear", "Mist/cloudy", "Rain/snow"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def main():
    day = load_day().reset_index(drop=True)
    X = features(day)
    models = {name: fit(name, X, day) for name in COMBINED}

    #predicts made-up days. each row needs month, weekday, weather and temperature, the rest is filled in
    #humidity and wind are the usual values for that month and weather, since rainy days are far more humid and the models
    #learned rain mostly through humidity. a month with under 5 days of that weather uses the weather's usual values instead
    by_month = day.groupby(["mnth", "weather"])[["humidity", "wind"]].agg(["median", "size"])
    by_weather = day.groupby("weather")[["humidity", "wind"]].median()

    def usual(col, m, w):
        if (m, w) in by_month.index and by_month.loc[(m, w), (col, "size")] >= 5:
            return by_month.loc[(m, w), (col, "median")]
        return by_weather.loc[w, col]

    def predict(rows):
        df = pd.DataFrame(rows)
        #rows that dont set the year or holiday are 2012 working days (fillna, since one row setting it leaves the rest blank)
        df["year"] = df["year"].fillna(2012) if "year" in df else 2012
        df["holiday"] = df["holiday"].fillna(0) if "holiday" in df else 0
        df["workingday"] = ((df["weekday"].isin(["Sat", "Sun"]) == False) & (df["holiday"] == 0)).astype(int)
        for col in ["humidity", "wind"]:
            df[col] = [usual(col, m, w) for m, w in zip(df["mnth"], df["weather"])]
        Xn = features(df).reindex(columns=X.columns, fill_value=0.0)  #same columns as training, months that arent in df are 0
        each = {name: m(Xn) for name, m in models.items()}
        return np.mean(list(each.values()), axis=0), each

    #---------- the day planner: every month, type of day, weather and temperature ----------
    #temperatures go in 5 degree steps over the range that month actually had
    grid = []
    for m in range(1, 13):
        temps = day.loc[day["mnth"] == m, "temp_f"]
        for t in range(int(np.ceil(temps.min() / 5) * 5), int(np.floor(temps.max() / 5) * 5) + 1, 5):
            for dt, wd in WEEKDAY.items():
                for w in WEATHERS:
                    grid.append({"mnth": m, "weekday": wd, "weather": w, "temp_f": float(t), "day_type": dt})
    comb, each = predict(grid)
    planner = {f"{g['mnth']}|{g['day_type']}|{g['weather']}|{int(g['temp_f'])}": [round(float(comb[i]))] + [round(float(each[n][i])) for n in COMBINED]
               for i, g in enumerate(grid)}
    temp_range = {m: [int(np.ceil(day.loc[day["mnth"] == m, "temp_f"].min() / 5) * 5), int(np.floor(day.loc[day["mnth"] == m, "temp_f"].max() / 5) * 5),
                      int(round(day.loc[day["mnth"] == m, "temp_f"].median() / 5) * 5)] for m in range(1, 13)}

    #how a day's rentals usually split across the 24 hours, for working days and days off, in each weather
    hour = load_hour()
    hour["off"] = np.where(hour["day_type"] == "Working day", "Working day", "Weekend")
    daily_weather = day.set_index("dteday")["weather"]
    hour["day_weather"] = hour["dteday"].map(daily_weather)
    share = hour.pivot_table(index=["dteday", "off", "day_weather"], columns="hr", values="cnt", aggfunc="sum", fill_value=0)
    share = share.div(share.sum(axis=1), axis=0).groupby(level=["off", "day_weather"]).mean()
    shapes = {f"{dt}|{w}": [round(float(x), 4) for x in share.loc[(dt, w)]] for dt in WEEKDAY for w in WEATHERS}

    #what a normal 2012 day looked like, to compare the forecast with
    y12 = day[day["year"] == 2012]
    normal = {f"{m}|{dt}": round(float(y12[(y12["mnth"] == m) & ((y12["day_type"] == "Working day") == (dt == "Working day"))]["cnt"].mean()))
              for m in range(1, 13) for dt in WEEKDAY}
    levels = [round(float(x)) for x in np.quantile(y12["cnt"], [1 / 3, 2 / 3])]  #below the first is a quiet day, above the second a busy one

    #---------- one change at a time, from a typical day ----------
    base = {"mnth": 5, "weekday": "Wed", "weather": "Clear", "temp_f": 70.0}
    jan_temp = round(float(day.loc[day["mnth"] == 1, "temp_f"].median()))
    changes = [
        ["A clear Wednesday in May, 70°F", "Starting point: a normal working day in 2012", {}],
        ["Misty or cloudy instead", "Same day, but gray and damp", {"weather": "Mist/cloudy"}],
        ["Rain or snow instead", "Same day, but wet", {"weather": "Rain/snow"}],
        ["45°F instead of 70°F", "A cold snap", {"temp_f": 45.0}],
        ["90°F instead of 70°F", "A heat wave", {"temp_f": 90.0}],
        ["A Saturday instead", "No commute", {"weekday": "Sat"}],
        [f"A January day at {jan_temp}°F", "Winter, at a normal January temperature", {"mnth": 1, "temp_f": float(jan_temp)}],
        ["The same day in 2011", "One year earlier, before the system grew", {"year": 2011}],
    ]
    comb, each = predict([{**base, **c} for _, _, c in changes])
    scenarios = [{"name": n, "note": note, "combined": round(float(comb[i])), "models": [round(float(each[m][i])) for m in COMBINED]}
                 for i, (n, note, _) in enumerate(changes)]

    #---------- what was learned about temperature ----------
    #every 2012 day is given the same temperature and the forecasts are averaged (a partial dependence curve),
    #so the curve shows temperature on its own, with each day keeping its real month, weekday and weather
    temps = np.arange(25, 100, 2.5)
    rows12 = y12[["mnth", "weekday", "weather", "holiday", "year"]].to_dict("records")
    curve = []
    for t in temps:
        comb, _ = predict([{**r, "temp_f": float(t)} for r in rows12])
        curve.append({"temp_f": float(t), "pred": round(float(comb.mean()))})

    out = {"members": COMBINED, "months": MONTHS, "planner": planner, "temp_range": temp_range, "shapes": shapes, "normal": normal,
           "levels": levels, "scenarios": scenarios, "temp_curve": curve}
    with open("docs/data/forecast.json", "w") as f:
        json.dump(out, f, separators=(",", ":"))
    for s in scenarios:
        print(f"{s['name']:32} {s['combined']:>6}  {s['models']}")
    print("temperature curve:", [(c["temp_f"], c["pred"]) for c in curve[::4]])
    print("2012 levels:", levels, "| planner cells:", len(planner))


if __name__ == "__main__":
    main()
