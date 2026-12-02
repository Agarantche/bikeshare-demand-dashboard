#compares different kinds of models for predicting daily rentals, plus a combined forecast that averages three of them,
#and saves the results for the dashboard (docs/data/models.json)
#every model learns from the same training days and gets scored on test days it never saw, using rmse:
#  rmse = sqrt(mean((predicted - observed)^2)), in rentals per day, lower is better
#run python compare_models.py (takes about a minute)
import json

import numpy as np
import pandas as pd
from lightgbm import LGBMRegressor
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LinearRegression, PoissonRegressor
from sklearn.metrics import mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeRegressor
from xgboost import XGBRegressor

from model import make_features, new_model
from prep import load_day

SEED = 0
TIME_CUT = "2012-07-01"  #the time split trains on everything before this day and tests on the last 6 months of 2012


#the same inputs as the dashboard model, plus month as a category so the straight-line models can follow the seasons
def features(day):
    X = make_features(day)
    months = pd.get_dummies(day["mnth"], prefix="month", dtype=float)
    months.index = day.index
    return X.join(months)


#each model: name -> (family, what it is, function that makes a new one)
#settings are fixed ahead of time (not tuned on the test days, that would be cheating)
MODELS = {
    "Average (no model)": ("Baseline", "Predicts the average day from the training data every time. Any real model has to beat this.",
                           lambda: DummyRegressor()),
    "Linear regression": ("Regression", "One straight-line effect per input, added together.",
                          lambda: LinearRegression()),
    "Poisson GLM": ("Regression", "A regression made for counts: each input multiplies rentals up or down, and it never predicts below 0.",
                    lambda: make_pipeline(StandardScaler(), PoissonRegressor(alpha=1e-4, max_iter=3000))),
    "Decision tree": ("Trees", "One tree of yes/no questions (like 'is it below 50°F?') that ends in an average.",
                      lambda: DecisionTreeRegressor(max_depth=5, min_samples_leaf=5, random_state=SEED)),
    "Random forest": ("Trees", "500 trees, each grown on a random sample of days, averaged together.",
                      lambda: RandomForestRegressor(n_estimators=500, min_samples_leaf=2, random_state=SEED, n_jobs=-1)),
    "Gradient boosting (dashboard)": ("Boosting", "scikit-learn's boosting on a log scale: the model behind the dashboard's expected rentals.",
                                      new_model),
    "LightGBM": ("Boosting", "Boosting where each new small tree fixes the mistakes of the trees before it (LightGBM library).",
                 lambda: LGBMRegressor(n_estimators=400, learning_rate=0.05, num_leaves=15, min_child_samples=10, subsample=0.8,
                                       subsample_freq=1, colsample_bytree=0.8, random_state=SEED, verbose=-1)),
    "XGBoost": ("Boosting", "The same boosting idea from the XGBoost library, with shallow trees.",
                lambda: XGBRegressor(n_estimators=400, learning_rate=0.05, max_depth=3, subsample=0.8, colsample_bytree=0.8, random_state=SEED)),
}
#the split versions train one model for registered riders and one for casual riders, then add them up
for base in ["LightGBM", "XGBoost"]:
    MODELS[f"{base}, split by rider type"] = ("Boosting", f"Two {base} models, one for registered riders and one for casual riders, added together.",
                                              MODELS[base][2])

#the combined forecast is the average of these three. they were picked with 5-fold cross validation on the training days only
#(the test days were never used to choose): a forest and two boosted models, so it doesnt lean on one way of learning
COMBINED = ["Random forest", "LightGBM, split by rider type", "XGBoost, split by rider type"]
COMBINED_NAME = "Combined forecast"


def rmse(y, p):
    return float(np.sqrt(np.mean((np.asarray(p) - np.asarray(y)) ** 2)))


#fits a model on the training days and gives back a function that predicts any days
#no model is allowed to predict fewer than 0 rentals
def fit(name, X, day):
    make = MODELS[name][2]
    if "split by rider type" in name:
        reg, cas = make().fit(X, day["registered"]), make().fit(X, day["casual"])
        return lambda Xn: np.clip(reg.predict(Xn), 0, None) + np.clip(cas.predict(Xn), 0, None)
    m = make().fit(X, day["cnt"])
    return lambda Xn: np.clip(m.predict(Xn), 0, None)


#how much worse the test rmse gets when one input is shuffled (its link to rentals broken), averaged over 20 shuffles
#inputs made of several 0/1 columns (like weekday) are shuffled together
def importance(predict, X, y):
    groups = {"Temperature": ["temp_f"], "Year (system growth)": ["year"], "Month": [c for c in X if c.startswith("month_")] + ["mnth"],
              "Weather situation": [c for c in X if c.startswith("weather_")], "Humidity": ["humidity"], "Wind": ["wind"],
              "Weekday": [c for c in X if c.startswith("weekday_")], "Working day / holiday": ["workingday", "holiday"]}
    base = rmse(y, predict(X))
    rng = np.random.default_rng(SEED)
    out = []
    for label, cols in groups.items():
        ups = []
        for _ in range(20):
            Xs = X.copy()
            Xs[cols] = X[cols].values[rng.permutation(len(X))]
            ups.append(rmse(y, predict(Xs)) - base)
        out.append({"input": label, "rmse_up": round(float(np.mean(ups)), 1)})
    return sorted(out, key=lambda r: -r["rmse_up"])


def main():
    day = load_day().reset_index(drop=True)
    X = features(day)

    #split 1: a random 80% of days to train on, the other 20% to test on
    tr, te = train_test_split(day.index, test_size=0.2, random_state=SEED)
    #split 2: train on the past, test on the future (the last 6 months of 2012)
    ttr, tte = day.index[day["dteday"] < TIME_CUT], day.index[day["dteday"] >= TIME_CUT]
    y, yt = day.loc[te, "cnt"], day.loc[tte, "cnt"]

    results, fitted, train_preds, test_preds, time_preds = [], {}, {}, {}, {}

    def score(name, family, about, p_tr, p_te, p_tt):
        r = {"name": name, "family": family, "about": about,
             "rmse_train": round(rmse(day.loc[tr, "cnt"], p_tr)), "rmse_test": round(rmse(y, p_te)),
             "mae_test": round(mean_absolute_error(y, p_te)), "r2_test": round(r2_score(y, p_te), 3),
             "rmse_time": round(rmse(yt, p_tt)), "r2_time": round(r2_score(yt, p_tt), 3)}
        results.append(r)
        print(f"{name:32} train {r['rmse_train']:>5}  test {r['rmse_test']:>5}  r2 {r['r2_test']:.3f}  time-split {r['rmse_time']:>5}")

    for name, (family, about, _) in MODELS.items():
        predict = fitted[name] = fit(name, X.loc[tr], day.loc[tr])
        train_preds[name], test_preds[name] = predict(X.loc[tr]), predict(X.loc[te])
        time_preds[name] = fit(name, X.loc[ttr], day.loc[ttr])(X.loc[tte])
        score(name, family, about, train_preds[name], test_preds[name], time_preds[name])

    #the combined forecast: the average of its models' predictions
    avg = lambda preds: np.mean([preds[n] for n in COMBINED], axis=0)
    fitted[COMBINED_NAME] = lambda Xn: np.mean([fitted[n](Xn) for n in COMBINED], axis=0)
    test_preds[COMBINED_NAME], time_preds[COMBINED_NAME] = avg(test_preds), avg(time_preds)
    score(COMBINED_NAME, "Combined", "The average of the random forest, LightGBM and XGBoost (both split by rider type) predictions.",
          avg(train_preds), test_preds[COMBINED_NAME], time_preds[COMBINED_NAME])
    combined = results[-1]
    #how often a test day lands within one rmse of the combined forecast (used for the "likely range" in the day planner)
    combined["within_rmse"] = round(float(np.mean(np.abs(test_preds[COMBINED_NAME] - y) <= combined["rmse_test"])), 3)

    best = min(results, key=lambda r: r["rmse_test"])["name"]
    best_time = min(results, key=lambda r: r["rmse_time"])["name"]
    date = lambda i: day.loc[i, "dteday"].strftime("%Y-%m-%d")
    out = {
        "split": {"train": len(tr), "test": len(te), "time_train": len(ttr), "time_test": len(tte), "time_cut": TIME_CUT,
                  "test_mean": round(float(y.mean())), "time_test_mean": round(float(yt.mean()))},
        "models": results, "best": best, "best_time": best_time, "combined": COMBINED_NAME, "members": COMBINED,
        #the test days with the actual rentals and the combined forecast (for the predicted vs actual chart)
        "test_days": [{"date": date(i), "actual": int(day.loc[i, "cnt"]), "pred": round(float(p)), "weather": day.loc[i, "weather"]}
                      for i, p in zip(te, test_preds[COMBINED_NAME])],
        #the last 6 months of 2012 with what the combined forecast, trained on the past, predicted
        "time_days": [{"date": date(i), "actual": int(day.loc[i, "cnt"]), "pred": round(float(p))} for i, p in zip(tte, time_preds[COMBINED_NAME])],
        "importance": importance(fitted[COMBINED_NAME], X.loc[te], y),
    }
    with open("docs/data/models.json", "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print("best on random split:", best, "| best on time split:", best_time)


if __name__ == "__main__":
    main()
