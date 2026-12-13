# Stage 14a: the screenshot script

`scripts/shots14a.cjs` takes both the before and the after set. Every scene is
staged with the sim's own functions round tribe 0's home on seed 42
(`scripts/stage.cjs`: the game is paused and never unpaused, ticks are stepped by
hand). Spots are found by search, not by fixed coordinates, so the same scenes
come out on both builds. SwiftShader, 1280x800 at deviceScaleFactor 2, JPEG
quality 90.

```
npx vite --port 5281 &
PORT=5281 node scripts/shots14a.cjs docs/screenshots/stage-14a/after          # every scene
PORT=5281 node scripts/shots14a.cjs docs/screenshots/stage-14a/after canoe-close dock-ghost   # just some
```

The before set (taken on b4a9822):

| scene | what it shows |
| --- | --- |
| settlement-close | the home settlement at the default camera (zoom 55, the game's own pitch): 3 Lodges, a War Lodge, a tower and a campfire round the Spirit Circle, 10 Kin |
| build-lodge-ghost | the Build menu open with a green Lodge ghost on a free spot near home |
| dock-ghost | the Build menu with a green Dock ghost on the nearest coast, pier toward the water |
| training-line | a War (Shieldbearer) Lodge with 7 Kin in its line, sent with the sim's QueueTrain |
| canoe-close | a canoe from a Dock with 6 Kin aboard, sailing out, close up |
| balloon-close | a balloon from a Balloon Lodge with 4 Kin aboard, flying, close up |
| paths-default, paths-close | 8 finished buildings round home at the default camera and close up (the baseline for the trodden paths) |

The after-only scenes check that their feature exists and are skipped otherwise:
`land-borders-tower` and `outside-land-ghost` need `src/sim/territory.ts`;
`docks-3-coasts` (`-1`, `-2`, `-3`) needs `src/sim/placement.ts` and claims each
coast with a finished tower first where it is outside our land;
`vehicles-model-debug` (`-canoe`, `-balloon`) needs the model debug page to have a
real `canoe` or `balloon` model. The models replace the pictures outright, so
`canoe-close` and `balloon-close` taken again are the comparison.

Found while taking the before set: on the before build the Dock's placement ghost
makes the bloom pass spread a NaN or a huge value over the whole frame, so the 3D
view goes black or white (seen under SwiftShader; the ghost's main model mesh is
the cause, hiding it or turning off `UnrealBloomPass` fixes it). The script checks
every shot for a black view, and Dock scenes for a view the bloom changes a lot;
then it turns the bloom off for that shot and prints a WARNING. The before
`dock-ghost.jpg` was taken that way.
