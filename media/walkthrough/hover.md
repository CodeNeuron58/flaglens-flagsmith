# Hover a flag, catch a typo

Hover any flag key in your code, such as `flags.isFeatureEnabled('new_checkout')`, to see its state and value in **every** environment.

Mistype a key and the SDK silently returns `false`. FlagLens underlines it instead:

```js
flags.isFeatureEnabled('new_chekout') // Unknown Flagsmith flag. Did you mean "new_checkout"?
```

Press **Ctrl+.** (**Cmd+.** on macOS) to fix the name, or create the flag in Flagsmith.
