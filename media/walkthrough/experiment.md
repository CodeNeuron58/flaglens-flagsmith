# Run an A/B test, ship the winner

The four Toggle Wars rounds, without leaving VS Code:

1. **Create a flag.** Select the code for version A (Alt-select a second block for version B) and run **Wrap as A/B Test** (`Ctrl+Alt+Shift+F`).
2. **Pick a metric.** Hover a `trackEvent('purchase')` call, or run **Create Experiment Metric**. FlagLens warns when an event name doesn't match a metric exactly, because metric events are case-sensitive.
3. **Split the traffic.** Run **Start Experiment** to choose the rollout and the variation split.
4. **Ship the winner.** Hover the flag to see users, conversions, lift and chance to beat control per variant, then **Roll out the winner**.

Experiments need Flagsmith's Experimentation (beta) on your server.
