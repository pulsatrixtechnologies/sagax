# Mascots

The characters a bot can wear (`bot.mascotLook`, `shared/mascot-look.ts`):
the owl, the crab, the Shapes, Trombi, Bunbu, and the Mastery characters (Shiba,
Grump, Ogre, Frog) that the Mastery achievements unlock
(`shared/mascot-unlocks.ts`, [achievements](achievements.md)). Each section
below describes one character: its art, its colors, its skins and its moves.

## Asleep, every character

On the desktop a sleeping mascot must not look idle. The stage carries
`data-asleep` when the mascot naps (`activity` `sleep`) or the brain's pose
is `sleep` while it rests (`src/components/floating-bots/sleep.ts`,
`mascotAsleep`; never while dragged, walking or flying). On top of each
character's own sleep move (closed eyes, a slow breath, a nap pose), the
shared layer darkens the character a little (brightness 0.8; never see-through, #11704) and
floats bold, outlined "z Z" glyphs beside its head, on the effects lane
(`floating-bots.css`, "asleep"). Under reduced motion the glyphs stand still,
"z Z" side by side, and the character keeps its sleeping face with no bob.
Covered by `src/components/floating-bots/sleep.test.ts`.

## Shiba

The Shiba Inu of direction C ("aplat net", approved by the maintainer on 2026-10-09): two
flat tones (the coat and the cream mask) and a shade crescent, one uniform
outline on the silhouette and the features alike. The body sits; the face is
three layers every expression swaps (eyes, brow spots, mouth) over a nose
that never changes. Three poses: `sit` (the approved art), `stand` (the walk,
four legs, the curled tail on the back) and `lie` (the loaf for naps). Under
48 px the drawing is a bust.

### Files

| What | Where |
|---|---|
| Art as data: parts, paint roles, sixteen faces, the three poses, pivots | `src/components/shiba-art.ts` |
| Skins | `src/components/skin-fx/shiba-skins.tsx` |
| Moves and the rig | `src/components/shiba-moves.ts` |
| The component | `src/components/ShibaMascot.tsx`, `shiba-mascot.css` |
| Desktop: render, menu moves, held activities, event cues, the bark | `src/components/floating-bots/mascots.tsx` (`ShibaRender`, `SHIBA_MENU_MOVES`, `shibaHeldFor`, `cueClipFor`) |
| Unlocks (Mastery) | `shared/mascot-unlocks.ts` (`shiba`), `src/components/achievements/mastery-art.tsx` |
| Phone | `ios/Sources/CompanionCore/ShibaStillArt.swift` (generated), `ShibaArt.swift`, `ios/App/Mascots/ShibaMascotView.swift` |

### Colours and skins

The default colour is orange (`SHIBA_DEFAULT_COLOR`). Thirteen skins
(`SHIBA_SKINS`): Plain (the bot's colour, free with the character), the
breed's coats Cream, Black and Tan, Red, Sesame and White (Rare, each on a
Mastery rung: `second-wind`, `common-thread`, `quiet-nights`), then the
premium set every Mastery character wears (Retro 98 and Gold on
`pack-leader`; Neon, Chrome, Glitch Epic; Holo, Molten Legendary). The
character itself unlocks with `hands-off` ([achievements](achievements.md)).

### Moves

The menu moves: bark, turn in circles, wag, sniff, head tilt, stretch, lie
down, shake off, wave, excited. Held: it walks while the window walks, runs
while it flies, sleeps, dangles while dragged, works, talks while the reply
streams and sits up attentive while its bot waits. Desktop cues: a bark for a
nudge, circles for an achievement, excited when a message lands, lying down
before a snooze. The bark is heard only when the person turns the bark sound
on (Settings > Appearance, off by default). Turn in circles is the owl's
in-place turn four times (hop plus squash-mirror, `Owl25D.flatTurn`), never a
depth spin of the flat drawing, then it sits.

## Grump

The grumpy cat of direction C ("aplat net", approved by the maintainer on 2026-10-09):
cream fur, dark point markings (the mask with its light blaze, the ears, the
tail), a white muzzle and chest, blue almond eyes slanted eight degrees with
a slit pupil, a small pink nose and a mouth whose corners drop very low. Two
flat tones and a shade crescent per part, one uniform outline that never
drops under 1.6 screen px. Under 48 px the drawing is a bust.

### Files

| What | Where |
|---|---|
| Art as data: parts, paint roles, sixteen faces, four stances, jointed tail, two-bone IK legs | `src/components/grump-art.ts` |
| Skins: palettes, gradients, the Shapes treatments, Void's lit eyes, the flat palettes the phone draws | `src/components/skin-fx/grump-skins.tsx` |
| Moves, the rig, the desktop clip map | `src/components/grump-moves.ts` |
| The component: CSS idle, the live rig writing poses onto the groups | `src/components/GrumpMascot.tsx`, `grump-mascot.css` |
| Desktop: render, menu moves, held activities, event cues | `src/components/floating-bots/mascots.tsx` (`GrumpRender`, `GRUMP_CUES`, `grumpHeldFor`) |
| Desktop behavior: the prowl, the cat's idle actions | `floating-bots/behavior.ts` (`cat`, trip phase `stalk`), `scheduler.ts` (`cat: true` actions) |
| Unlocks (Mastery) | `shared/mascot-unlocks.ts` (`grump`), `src/components/achievements/mastery-art.tsx` |
| Phone | `ios/Sources/CompanionCore/GrumpStillArt.swift` (generated), `GrumpArt.swift`, `ios/App/Mascots/GrumpMascotView.swift` |

### Colours

The markings are the bot colour deepened like a colourpoint cat's (42 % toward
a dark brown); a light colour is darkened further until the mask reads on the
fur (contrast 2.2 or more). The cream fur takes 8 % of the markings. Where no
bot gives a colour, Grump is a warm brown.

### Faces

The sixteen Shapes ids. The approved moods are five of them: idle is
`neutral` (half lids sloping out, pinched brows, the deep arc), happy is
`happy`, thinking is `curious`, alert is `surprised`, sleepy is `sleepy`.
The pupil is a slit at rest and dilates (scared, excited, sad, shy). The
app's states map to faces through the same table as the Shiba
(`shibaExpressionFor` in Avatar.tsx).

### Skins

| Skin | Rarity | Unlock (Mastery) | Look |
|---|---|---|---|
| Plain | Common | with Grump (`reviewer`) | the bot colour on the points |
| Tuxedo | Rare (named) | `prompter` | black, white bib and socks, green eyes |
| Calico | Rare (named) | `prompter` | the mask split orange and black down the blaze |
| Tabby | Rare (named) | `red-pen` | striped all over, green eyes |
| Siamese | Rare (named) | `red-pen` | seal points on pale fur, deep blue eyes |
| Void | Rare (named) | `not-so-fast` | all black, eyes glowing in the bot colour (or a cat's yellow green) |
| Retro 98, Gold | Rare | `justice-of-peace` | 64-colour coat with a dithered shade; a lucky gold figurine with emerald eyes |
| Neon, Chrome, Glitch | Epic | the shared Mastery premium rungs | the Shapes treatments per part |
| Holographic, Molten | Legendary | the shared Mastery premium rungs | the Shapes treatments per part |

Legacy ids (`tux`, `tortie`, `tiger`, `colourpoint`, `black`, `retro`, `royal`,
`metal`, `cyber`, `holographic`, `lava`...) read as the current ones.

### Moves

Thirty-one moves, pure functions of time (`grumpMoveAt`). The fourteen every
character plays: idle, blink, look, nod, shake, bounce, wave (reluctant),
think, celebrate, sleep (curled), alert, talk, listen, work. The cat's own:

| Move | What it does |
|---|---|
| walk | a cat's lateral sequence, eight keyframes of the paw's path (0.88 s), IK legs that never slide into the ground, head steady, ears and tail trailing |
| stalk | low and slow, the body sunk over bent legs, head forward, tail low with a twitching tip |
| sitUp, loaf | from the loaf to sitting tall; the loaf with half lids and one slow blink a cycle |
| stretch | the front (chest down, rump up, a yawn), then the back (a hind leg out behind) |
| groom | licks the paw, rubs it over the face and behind the ear |
| tailFlick, earsFlat, slowBlink | annoyed; an error; content |
| knead | the front paws press in turn, eyes half shut |
| pounce | crouch, rump wiggle, spring, land |
| ledge | hops up onto a ledge, sits there a moment, hops down |
| curl | turns once on the spot, then the ball with the tail around the front |
| yawn, hiss, bonk, drag | a yawn and a head shake; puffed with ears flat and fangs; two head bonks; dangling, unimpressed |

The rig (`GrumpRig`) blends the idle life, one held activity and one
one-shot move; a stance change lands with a small squash. Reduced motion
never runs it: a move only shows its face (`grumpReducedFace`). Two live
Grumps hold 60 fps in Chrome.

### On the desktop

It walks while the window walks. Every few minutes it prowls: it stalks low
and slow to a spot within its room and loafs there (never while the chat is
open or its bot waits for an approval, never under reduced motion). When
idle it grooms, flicks its tail, slow blinks, kneads, loafs and hops onto a
ledge. Events: a head bonk at a nudge, kneading for an achievement, a pounce
on a new message, curled up before a snooze, a hiss at a refused approval,
ears flat on an error. The bot page's mascot and the desktop mascot's Moves menu play
stretch, groom, knead, pounce, ledge, hiss, bonk, slow blink, tail flick,
yawn, curl and wave.

### Keyframe renders

`grumpPoseSvg` draws any frame of a move as SVG (the tests use it). To look at
a move, render a few frames of `grumpMovePose(move, t)` to a page and take a
headless Chrome screenshot.

## Ogre

The big green ogre, direction C ("aplat net"), approved on 2026-10-09: a
bald inverted-pear head, trumpet ears, a heavy brow, a three-lobed nose, a
wide mouth with two upper incisors on the idle smile, a massive neck, a cream
tunic under an open vest. Two flat tones
and one shade crescent per part, one uniform outline (1.9 units, never under
1.6 screen px), geometric shapes, the same family as Shiba.

### Files

| File | What it holds |
|---|---|
| `src/components/ogre-art.ts` | The art as data: paths, paint roles, the sixteen faces, the mouths, the colors, the limbs (two bones placed by a hand or a boot), the marks (Lava's cracks, Armor's rivets). |
| `src/components/ogre-rig.ts` | One moment of the drawing (`OgreFrame`) and the drawing at that moment as nested groups (`ogreFrameLayers`), shared by the component, the tests and the renders. |
| `src/components/ogre-moves.ts` | The moves (frames over time), `OgreRig` (idle life, held activity, one-shot, blending), the clip map, the desktop mapping. |
| `src/components/OgreMascot.tsx`, `ogre-mascot.css` | The component: the still drawing with a CSS idle, the rig while a move plays. |
| `src/components/skin-fx/ogre-skins.tsx` | The thirteen skins. |
| `ios/Sources/CompanionCore/OgreStillArt.swift` | Generated from the art by `src/components/ios-mascot-export.test.ts`: the phone's still frames. |
| `ios/App/Mascots/OgreMascotView.swift` | The phone's drawing. |

### Stances and crop

- `rest`: the approved head and shoulders, what every avatar shows.
- `stand`: the whole ogre (the same head at 0.58 on a barrel body with a
  belt, two arms, two legs) for the walk and the moves that need hands.
- `log`: the whole ogre sitting on a log, for the nap.
- Under 48 px the drawing is the bust (`5 12 90 90`), the trumpets kept.

### Faces

The sixteen ids of the Shapes (`SHAPE_EXPRESSIONS`), so a state or a clip
names one face for every character. The approved moods are five of them:
idle is `neutral`, happy is `happy`, thinking is `curious`, alert is
`surprised`, sleepy is `sleepy`. The app's states map as Shiba's do
(`ogreExpressionFor` in `Avatar.tsx`).

### Colors

- Skin: the ogre green `#9DBE4A` a quarter (24 %) toward the bot color,
  in HSL so the hue and lightness move while the saturation stays an
  ogre's (`tintColor`).
- Vest: the bot color worn as leather (42 % toward brown, as approved);
  a light color (white, the pastels) is darkened until the cream tunic
  reads against it (contrast 1.6 or more).
- Without a bot color: the archetype's green and brown vest.

### Skins

| Skin | Rarity | Look |
|---|---|---|
| Plain | Common | The bot's color. |
| Swamp | Common | Deep bog green, a mud vest. |
| Moss | Common | Bright spring green, a moss vest. |
| Stone | Common | A grey granite ogre, a slate vest. |
| Lava | Rare | A basalt ogre whose cracks glow, embers for eyes, heat over the head. |
| Armor | Rare | Riveted plate steel for a vest, the chrome sweep on the plates. |
| Retro 98 | Rare | The sixteen colors, a black outline, a dithered shade. |
| Gold | Rare | A solid gold ogre in a royal vest. |
| Neon | Epic | Tubes of light on a dark ogre. |
| Chrome | Epic | A mirror ogre. |
| Glitch | Epic | Split channels and scan lines. |
| Holographic | Legendary | Pearl and rainbow foil. |
| Molten | Legendary | Rock and flowing magma. |

Unlocks come from the Mastery registry: Conductor unlocks Ogre; Swamp and
Moss come with Ten Hands, Stone and Lava with Plugged In, Armor with Swarm;
Full House gives Retro 98 and Gold; the five hardest skins come from the
cross-character achievements.

### Moves

The fourteen moves every character plays, ported to an ogre, then its own:

| Move | What it does | Desktop trigger |
|---|---|---|
| idle | Standing at ease: a heavy breath, the weight shifting between the boots, seeded slow blinks. | Always under the rest. |
| blink, look, nod, shake | The small ones; the head and the trumpets follow the eyes. | Clips (look, bob, headSpin, wink). |
| bounce | A crouch, a short heavy hop, a squashed landing that shakes the ground. | hop, jump, land. |
| wave | The right arm up, the open hand swinging from the elbow. | wave. |
| think | The head scratch: one hand at the side of the head, the other fist on the hip, thought bubbles. | The bot thinks (pose `think`), scratch, confused. |
| celebrate | Two heavy hops, fists pumping. | Moves menu. |
| sleep | Sits on a log, the head nodding, a snore bubble that swells under the nose and pops, z's. | The mascot sleeps; a snooze. |
| alert | Startled: a jump back, the eyes wide, the trumpets straight up. | surprised, startled. |
| talk, listen, work | Talking with a gesturing hand; a hand cupped behind a trumpet; a fist pounding a palm. | A reply streams; the bot works. |
| walk | The heavy walk: eight keys per stride pair on a periodic spline (contact, down, passing, up on each foot), the body dropping on each landing, the belly, the head and the trumpets following a beat late, dust and a ground shake on every contact. | The window travels (idle wander). |
| laugh | The belly laugh: rocked back, the hands on a bouncing belly, the face thrown up. | love (many strokes), Moves menu. |
| crossArms | Arms crossed, a boot tapping, a sceptical head tilt now and then. | An approval or an error waits on the person (pose `alert`). |
| roar | A crouch, then the roar: the jaw dropped, the lower tusks out, the trumpets flat back, shock lines, the air shaking. | A task failed or refused (sad), angry. |
| flex | The double biceps flex, the biceps swelling, sparkles. | A task done (celebrate). |
| earWiggle | The trumpets wiggle left and right, quick then settling. | A nudge, a stroke (petted). |
| stomp | Stomps around a small circle, fists up, the ground shaking. | An achievement, dance. |
| stretch | Up from the log, arms overhead, a huge yawn, a shake out. | Waking. |
| chomp | A message flies in; the ogre grabs it and eats it in three bites, crumbs flying, then pats its belly. | A reply lands. |
| drag | Dangling: arms up, the boots kicking slowly. | Dragged. |

The rig blends a move in over 0.15 s and out over 0.22 s; a change of
stance lands with a squash. The desktop runs it at most 60 frames a second
and not while hidden; each step and stomp jolts the drawing by a pixel or
two. Under reduced motion nothing moves: a move only shows its face.

The Moves menu names Ogre's moves (Belly laugh, Roar, Flex, Stomp, Chomp,
Ear wiggle, Head scratch, Stretch, Wave, Hop) and plays them through the
shared clips.

### Checking the animation

`ogreFrameSvg(ogreMoveFrame(move, t), { size })` draws any frame as an SVG
string; render six frames of a move to PNG with headless Chrome to look at
it. The keyframes of the heavy walk and the belly laugh were checked that
way while tuning.

## Frog

The smug sad frog, approved by the maintainer on 2026-10-09 in direction C ("aplat net":
two flat tones plus a shade crescent, one uniform outline, never under 1.6 px
on screen). An original drawing: the head's outline carries the two eye
domes, heavy lids and wide flat lips carry every face, the shoulders hunch up
along the cheeks. Full drawings keep palmate hind legs (fat thighs, shorter
shins, webbed feet as one silhouette) in a sitting squat that kicks out on a
hop. No meme pose, no text, no clothing.

| Piece | Where |
|---|---|
| Art (paths, paint roles, sixteen faces, bust crop under 48 px) | `src/components/frog-art.ts` |
| Component (CSS idle, rig, skins, effects) | `src/components/FrogMascot.tsx`, `frog-mascot.css` |
| Moves (keyframe tracks, rig, desktop mapping) | `src/components/frog-moves.ts` |
| Skins | `src/components/skin-fx/frog-skins.tsx`, `shared/mascot-look.ts` (`FROG_SKINS`, `FROG_SKIN_TIER`, `LEGACY_FROG_SKINS`) |
| Phone | `ios/Sources/CompanionCore/FrogStillArt.swift` (generated by `src/components/ios-mascot-export.test.ts`), `FrogArt.swift` (palettes, fixture-checked), `ios/App/Mascots/FrogMascotView.swift` |

**Faces.** The sixteen Shapes ids (`neutral` ... `sleepy`). The brow layer
exists and stays empty: a frog has no brows, the lids do that work. The
approved moods: idle is the half-lidded side glance (lids sloping down
outward), thinking is two different lids with the gaze up and away, alert the
wide round eyes and the small round mouth, happy the arches and the smile,
sleepy the closed curves and the z.

**Color.** The skin is the frog green `#74AE48` taking 24 % of the bot's
color (`tintTone`: hue and lightness move, saturation never drops under the
green's), darkened just enough for a light color to keep the pale belly
readable (`SKIN_MIN_CONTRAST`). The lips stay brick red.

**Skins.** Plain (the bot's tint) comes with the character. The real frogs
are Rare, each on a Mastery rung (`shared/mascot-unlocks.ts`, docs/achievements.md):
Leaf and Tree frog (red eyes, orange toes, a blue flank) on `thrifty`, Poison
dart (cobalt, black spots) and Bullfrog (brown, mottled, a yellow throat) on
`translator`, Ghost (the see-through glass frog) on `skill-smith`. Retro 98
and Gold come with `total-recall`; Neon, Chrome, Glitch (Epic), Holographic
and Molten (Legendary) with the cross-character achievements, with the
Shapes, Trombi and Shiba treatments. `polyglot` unlocks Frog itself.

**Moves.** The fourteen every character plays (idle, blink, look, nod, shake,
bounce, wave, think, celebrate, sleep, alert, talk, listen, work), then the
frog's own: walk (a hop each cycle), hop (a real jump arc in ten keys:
crouch, push with the legs out, rise, apex, fall, touch down, landing squash,
overshoot, settle), long jump, puff (the throat sac), tongue (catches a fly,
the gulp shuts both eyes), blinkOne (one lid at a time), smug nod, sink (the
pond hides the lower third), lily nap, leg stretch, croak (the sac past full
and a shake), shiver, side-eye, drag (legs dangling). Shakes stay at 4 Hz or
less.

**Desktop.** `frogHeldFor` keeps an activity going: hopping along while the
window walks, a run of long jumps while it flies (the idle long jump to a
random spot every few minutes), the lily nap while asleep, dangling while
dragged, sunk while its bot waits for an approval, the throat puff while it
works, talking while the reply streams. `frogCueFor` plays a one-shot on a
change: side-eye on an approval request, shiver on a refusal or an error,
smug nod when a task succeeds, leg stretch after a nap. A nudge croaks, a new
message flicks the tongue. The rig runs at the display's rate up to 60 fps,
pauses off screen, and under reduced motion only shows a move's face (and the
pond or the pad, still).

**Checks.** `src/components/frog.test.ts` (art, faces, color, skins, look),
`src/components/frog-moves.test.ts` (moves table, the hop arc, the throat,
the tongue, one lid at a time, the pond, the pad, the rig's layering, the
desktop mapping), `MascotLookFixtureTests` on the phone (palettes and faces).

## Crab

The pixel-rect crab: only axis-aligned rectangles, one coral fill
(`#DD775B`) and two black square eyes, two stub arms and four legs. The idle
sprite is a 15-cell grid mapped into the 0..100 drawing box
(`shape-rendering="crispEdges"`). It is a free default character with the
owl (`DEFAULT_CHARACTERS`), not a Mastery character. Do not brand it Claude
or Clawd in product strings.

| Piece | Where |
|---|---|
| Art (rects, pivots, bust crop under 48 px) | `src/components/crab-art.ts` |
| Component (CSS idle, rig) | `src/components/CrabMascot.tsx`, `crab-mascot.css` |
| Moves (keyframe tracks, rig, desktop mapping) | `src/components/crab-moves.ts` |
| Skins | `src/components/skin-fx/crab-skins.tsx`, `shared/mascot-look.ts` (`CRAB_SKINS`, `CRAB_SKIN_TIER`, `LEGACY_CRAB_SKINS`) |
| Phone | `ios/Sources/CompanionCore/CrabArt.swift`, `ios/App/Mascots/CrabMascotView.swift` |

**Color.** Plain takes 45 % of the bot colour into the coral (`crabFill` /
`mixColor`). Named skins keep their own fill: Coral, Sand, Ink (cream eyes),
Mint. All five skins are common.

**Moves.** Idle bob, blink, look, wave (right arm), walk (a looping scuttle
on opposite leg pairs), scuttle (three walk cycles side to side, the Moves
menu), hop (crouch, lift, landing squash, min sy under 0.94), celebrate,
sleep, talk, listen, work, alert, drag. No GSAP: CSS idle on avatars, the JS
rig on the desktop mascot.

**Asleep.** The face `asleep` draws the eyes closed: a 4x1 dash on the eye's
lower row (`crabEyeDraw`), wider than the eye so it never reads as the happy
squint or the sleepy lid, and never squashed by a blink. The sleep move
breathes slowly (4.2 s): the whole sprite rises one cell on the inhale and
settles back, rigid like every crab move. The app's avatars do the same in
CSS (`crab-mood-sleeping`, `crab-breathe`). Under reduced motion the eyes
stay closed and nothing moves.

**Desktop.** `crabHeldFor` keeps an activity going: scuttling while the
window walks, hopping while it flies, sleeping, dangling while dragged,
working, talking while the reply streams, listening while its bot waits.
Cues: a wave on a nudge, a hop for an achievement, a look when a message
lands, sleep before a snooze. The Moves menu: Wave, Hop, Look, Scuttle /
Trotter, Celebrate.

**Checks.** `src/components/crab.test.ts` (art, skins, look, drawing),
`src/components/crab-moves.test.ts` (moves table, hop squash, scuttle,
wave, the rig, the desktop mapping), `MascotLookFixtureTests` on the phone
(palettes).

## Shapes

The Shape character (`character: "shape"`): one body with two eyes, drawn by
the open-bot-avatar engine (MIT, npm `open-bot-avatar` pinned in
package.json, see NOTICE; #4145). Each shape id is one engine definition
(`src/components/shape-avatar.ts`): the engine's own example or gallery
avatar where it is the same object (star, cloud, ghost, cat, shield, and the
objects pad, cup, bulb, say, sprout, tome, ship), our own body baked from
`shared/mascot-geometry.json` into `shared/shape-avatars.json`
(`scripts/bake-engine-shapes.mjs`) for the rest, and the gallery's other
avatars (`GALLERY_SHAPES`) as shapes of their own in the picker. Every
shape's still (the engine's three moods at rest) is baked by the same script
into `src/components/shape-stills/<id>.json` and loaded the first time the
shape shows (`shape-stills.ts`): the page never runs the engine's volume
inference for a list, and every small avatar is one image shared by every
avatar of the same shape, colour and mood, with no animation loop. The large
mascot (88 px and up, or asked in full) is live: the engine's frames
(`avatarFrame`) on its one shared clock, written onto one SVG (volume,
breath, blinks, pointer gaze, the bot's mood: thinking at work, happy when
done), resting off screen. The mascots of the sidebar (rows, pinned tiles,
the rail) are live too, whatever their size: see "Sharp and alive in the
sidebar" below (#5404). A bot at rest whose own face is a working one
(a pinned face, a bot about code) keeps its own body: the app asks the
engine's `idle` for the pose its `thinking` held until 0.2 (`engineFrame`:
turned, tipped up and rolled, the eyes up and away under two lids). The
engine's states and look settings are described under "States and look
settings" below (#5349). Reduced motion draws the still. A skin paints the
body's colour and eyes and, for the premium skins, its own layers (texture,
edge, glow, particles; `shapeSkinLayers`) on the body's face, the largest
cross-section under its projection, with the eyes over it. The fourteen moves
(`SHAPE_MOVES`) play over the engine at any size from their own timelines
(`shape-moves.ts`): the body's motion, the eyes closing or opening, the turn
into the egg, the hexagon or the triangle, and the dots, mark, badge, rings,
ribbons and specks beside it; a tap on a shape in the sidebar plays one.
Colour stays on the bot. Custom definitions on
`mascotLook.avatarDef` are fitted into the engine's box. That field also
takes an open-bot-avatar definition as is (#4160): the circled "+" at the
end of the mascot picker's Shapes grid (#5369) takes the JSON the engine's
editor or its prompt gives (pasted, typed, dropped or chosen as a file),
checks it with `validateAvatar` (`shared/engine-avatar-def.ts`, again on the
server through `mascotLookSchema`) and stores it on the look; the grid
shows it after the catalog shapes, named in its tooltip, as the chosen shape,
and picking a catalog shape drops it. The bot's catalog shape stays on the look, so a build or a
platform that cannot draw the pasted one shows that shape (a stored
definition that no longer validates drops alone, never the whole look). The former desktop
engine (`shape-engine.ts`, `shape-volume.ts`, `shape-motion.ts`) stays as the
reference the phone's Swift engine is generated from until the phone follows
(#4159). Every definition is checked with `validateAvatar`
(`shape-avatar.test.ts`); captures and the forty-bot cost measure:
`scripts/capture/shape-mascots.mjs`. An update of the engine is proven with
`scripts/capture/shape-engine-update.mjs`: every shape and a pasted one,
before and after, still and live, light and dark, then `--compare`. The
gallery copy in `third_party/open-bot-avatar/gallery` holds the engine's
files unmodified: a definition upstream redraws comes with the update (the
palette, the rocket and the witch hat with 0.4, the owner's word for
`shape-object-look.regression.test.ts`), shown before and after in the pull
request. Its `egg` is kept there without a picker entry, the app's own Egg
holding that id (#5279).
The 0.5 line (#5347) changes no drawing of the app: the stills bake to the
same text, and only the phone's bundled engine is regenerated. Its states
and marks of a host's own are not used here.

### States and look settings (#5349)

**States.** A shape takes one of the engine's six agent states from what the
bot is really doing: `agentStateForBot` (`src/lib/mascot.ts`) reads the same
live signals as `stateForBot` (one reader, `liveSignals`), and nothing of
the bot's profile or of a pinned face:

| What the bot does | State | What the engine draws |
|---|---|---|
| Nothing | `idle` | The bot's own face, as before |
| A card or a question waits for the person (`activity: "waiting-on-you"`, an options card) | `waiting` | Leans, eyes open: the engine's slits read as a bot asleep (`engineState`, #11390) |
| The last step failed | `blocked` | An exclamation mark in the body's place |
| A turn runs, nothing on screen yet | `thinking` | The bot's own body at work (never the engine's three dots, #5415); mount paths use `mountPose` (#5539) |
| A turn runs, a step is on screen | `working` | Bent over its work; ribbons sweep round it (live only) |
| A finished turn is unread | `done` | Happy; live, it turns in a cage of ribbons |

A bot that waits for the person is never drawn asleep (#11390): `BotAvatar`
sets a chosen sleeping face (`ASLEEP_STATES`) aside while it waits, the desktop
mascot picks no yawn and no nap and does not doze on a held call, and the phone
follows the same rule (`Bot.waitsForPerson`).

Nobody chooses a fixed state and none is stored (the look's schema refuses a
`state` key). `BotAvatar` reads the bot's own live fields; a caller that
holds the conversation passes `agentState` with its messages (the sidebar,
the chat header). A small avatar draws the state's still (`stateStill`: the
engine's frame at rest, inferred the first time a bot of that shape is in
that state, then kept; no ribbon); a large one, and one of the sidebar
(#5404), is live (`avatarFrame` with the animator's `stateAge`), ribbons
drawn with their gradients (`shapesMarkup`). A skin never paints a mark (`skinFace` skips `mark-`
slices): the dots and the exclamation mark take the body's colour. The
desktop mascot keeps its own clips.

**Look settings.** Stored on `mascotLook` (`shared/mascot-look.ts`), each
only when it differs from the default, so a look nobody touched keeps the
keys it had (`withEngineLook`; `engineLookOf` fills the defaults in):

| Key | Values | Default (today's drawing) |
|---|---|---|
| `material` | `flat`, `fluffy`, `glass` | `flat` |
| `mood` | `neutral`, `happy` | `neutral` (eyes on top of any state, #5540; phone eye morph is #5541) |
| `eyeColor` | `#rrggbb` | the skin's own ink |
| `depth` | 0 to 14 | the engine's natural depth (6); the Outline skin is flat |
| `followPointer` | boolean | `true` |

Fluffy and Glass are painted by the engine itself on its canvas with WebGL2
(`shape-material.tsx`, `mountAvatar`), loaded the first time a mascot wears
one; small avatars mount the engine's still, but the sidebar's, which are
live (#5404). A material takes the bot's
colour in place of the skin, and plays none of the fourteen moves; without
WebGL2 the mascot is drawn flat with its skin. The mascot picker (below)
sets the material, the mood, the pointer the eyes follow and the motion, for
the shapes only. The volume (`depth`) and the eye colour (`eyeColor`) are no
longer set on the screen: a value a bot already stores is kept and drawn.
The six states are never chosen: they follow the bot's activity
(`agentStateForBot`). The desktop window's validator
(`electron/floating-bot-window.mjs`) and the phone's model
(`MascotLook.EngineSettings`) carry the keys; the phone does not draw them
yet, and the desktop mascot window does not draw the free colour yet.

### Sharp and alive in the sidebar (#5404)

**Sharp.** A body in a material is a canvas the engine sizes itself: the
width its host is laid out at, times the device pixel ratio
(`paintCanvas`). It cannot see a CSS transform. The sidebar draws a shape
1.6 times larger than its portrait so the body fills the box (`BotAvatar`
`fillBox`, `SHAPE_FILL_SCALE`); that was a `transform: scale(1.6)`, so the
browser stretched a 104-pixel bitmap over the 166 pixels the pinned tile
shows on a Retina screen (60 over 96 in a row): blurry, like a small image
enlarged. The fill is now the mascot's own laid-out size (`avatarFillBox`:
an absolutely placed box 1.6 times the portrait, about the same point,
50% across and 38% down; `ShapeMascot` `drawSize`), so the engine paints as
many pixels as the screen shows. `size` still says what the mascot is (the
live threshold, a skin's detail): a filled 64 px avatar is no large mascot.
Never enlarge a mascot with a transform; lay it out at the size it shows.

**Alive.** `SidebarMascotAvatar` asks every shape alive (`BotAvatar`
`shapeAlive`, `ShapeMascot` `alive`): the idle life (breath, blinks, the
eyes on the pointer) and the six states with their motion, on the loop the
large mascot uses, flat (`useLiveShape`) or in a material (the engine's own
canvas loop). It is still under reduced motion (the bot's Motion setting of
the picker's gear, else the device's), and a tap still plays its move.

**The seats** (`shape-alive.ts`). A live mascot is redrawn thirty times a
second, and a sidebar may show dozens: a page gives out `ALIVE_SEATS`
seats, twenty. Only a mascot on screen asks for one, with no margin: off
screen (under the scroll box's fold, or in the closed drawer, slid off the
left edge under 640 px) it is the still image and its loop stops. A window
of the usual height, the account menu closed as it is once a bot is opened,
shows 10 mascots at 860 px and 12 at 1000 px in comfortable rows, 12 and 15
in compact ones (the pinned tile and the rows): under the seats, so every
one of them lives all the time and nobody takes a turn; so does a window up
to 1440 px tall in comfortable rows (20 on screen), 1250 px in compact
ones. The pinned tile sits first and never takes turns (`PINNED_TILE_SEAT`,
`keep`): it lives whenever it is on screen. The faces of a group's stack
share one seat (`share`). Past twenty on screen, a bot that is doing
something sits next, and the mascots at rest take turns: every `ALIVE_TURN_MS` (1.5 s), the one that
waited longest takes the seat of the one at rest that lived longest, which
rests as its still (one seat at a time: a body in a material builds its
mesh when it sits, and several at once made a frame of 70 ms). The turns
stop while the window is hidden. A body in a material under the device's
reduced motion takes no seat, even with the bot's Motion on Full: the
engine holds it still (`engineStill` in `ShapeMascot.tsx`; #5389 tells the
engine the bot's own choice). A material makes no context per mascot: the
engine paints every Fluffy body through one shared WebGL2 context, and
every Glass body through another. The number of seats comes from the
measure of `scripts/capture/sidebar-mascot-quality.mjs` (`--seats`), which
also takes the captures (the tile, a row and the chat pill enlarged four
times, pixel for pixel) and reads each canvas' pixels against the pixels it
is shown over.

In a row the drawing stops 1 px short of the name (a `clip-path` on
`[data-sidebar-row-avatar]`, as wide as the gap to the name less 1 px: 9 px
comfortable, 7 px compact; none in the rail, which has no name). Alive,
`done`'s ribbons swing wider than the body and reached 2 px over the first
letters (`working`'s came within 1 px of them); the engine's drawing is not
changed, and nothing else of a row's drawing reaches that far.

What it costs, thirty bots, headless Chrome at a device pixel ratio of 2,
Apple M3 Max, one core = 100%, median of 3 runs, the account menu closed
(2026-11-26; before #5404, every mascot a still: the page 3 to 5%, the GPU
process 1 to 6%). The machine was busy with other work (a load average of
14 to 79 over one minute, on 16 cores), so a few points either way are
noise: with 12 alive, flat in a light skin read 25.9% against 31.4% with 8,
and a second run of the light materials with 16 alive (load 278 to 339)
read 27 frames a second for Fluffy and 30 for Glass, against 25 and 36
below.

Windows of the usual height, the account menu closed, comfortable rows
(taken with 16 seats; twenty change nothing there, never more than 12 are
on screen):

| Finish | Skin | Window | On screen | Alive at every look | Page (renderer) | GPU process | Frames a second |
|---|---|---|---|---|---|---|---|
| Flat | dark | 860 px | 10 | 100% of the looks | 22.3% | 7.6% | 60 |
| Flat | dark | 1000 px | 12 | 100% of the looks | 24.3% | 8.5% | 60 |
| Flat | light | 860 px | 10 | 100% of the looks | 31.7% | 31.2% | 60 |
| Flat | light | 1000 px | 12 | 100% of the looks | 39.7% | 37.6% | 60 |
| Fluffy | dark | 860 px | 10 | 100% of the looks | 9.2% | 17.2% | 60 |
| Fluffy | dark | 1000 px | 12 | 100% of the looks | 9.6% | 17.4% | 60 |
| Fluffy | light | 860 px | 10 | 100% of the looks | 10.2% | 38.5% | 60 |
| Fluffy | light | 1000 px | 12 | 100% of the looks | 10.4% | 49.6% | 60 |
| Glass | dark | 860 px | 10 | 100% of the looks | 8% | 13.9% | 60 |
| Glass | dark | 1000 px | 12 | 100% of the looks | 8.6% | 16.3% | 60 |
| Glass | light | 860 px | 10 | 100% of the looks | 9.9% | 45.2% | 60 |
| Glass | light | 1000 px | 12 | 100% of the looks | 10.8% | 55.6% | 60 |

A window 2400 px tall, the thirty bots on screen, by number alive (frames
a second, page, GPU process):

| Alive | Flat dark | Flat light | Fluffy dark | Fluffy light | Glass dark | Glass light |
|---|---|---|---|---|---|---|
| 8 | 60 · 24.2% · 9.6% | 60 · 31.4% · 28.9% | 60 · 12.4% · 14.8% | 34 · 11% · 80.4% | 60 · 9.3% · 15% | 29 · 7.8% · 87.2% |
| 12 | 60 · 30.9% · 12% | 60 · 25.9% · 29.8% | 60 · 12.3% · 18.7% | 30 · 12.1% · 77% | 60 · 11% · 20.9% | 28 · 8.2% · 87% |
| 16 | 60 · 35.4% · 10.5% | 60 · 43.7% · 47.8% | 60 · 11.9% · 20.7% | 25 · 8.6% · 73.5% | 60 · 8.1% · 18.2% | 36 · 8.7% · 86.8% |
| 20 (the page's) | 60 · 43.1% · 15.5% | 60 · 49% · 48.5% | 60 · 11.9% · 27.9% | 23 · 8.3% · 68.3% | 60 · 12.3% · 28.9% | 27 · 9.1% · 86% |
| 24 | 60 · 54.5% · 17% | 60 · 50.9% · 55% | 60 · 12.4% · 32.4% | 21 · 9.8% · 67.3% | 60 · 12.8% · 33.8% | 27 · 8.9% · 82.9% |
| 30 (all) | 60 · 57.2% · 16.4% | 60 · 58.2% · 63.2% | 60 · 11.1% · 39.9% | 18 · 8.9% · 65.7% | 60 · 12.2% · 40.5% | 26 · 9.1% · 84.1% |

Why twenty, and the turns past it (an agent's choice, not an owner's
decision):

- Every window of the usual height lives whole, in both densities, with
  room: the most on screen there is 15 (compact rows, 1000 px). With 16
  seats a compact window of 1100 px already took turns; twenty cover a
  window 1440 px tall in comfortable rows.
- Past twenty on screen the turns hold the cost where it is with twenty.
  With the thirty alive instead: flat holds 60 frames a second but the page
  takes 57.2% of a core in a dark skin and 58.2% in a light one (43.1% and
  49% with twenty); Fluffy and Glass hold 60 in a dark skin, the GPU
  process at 39.9% and 40.5% (27.9% and 28.9% with twenty): there the turns
  save GPU time, not frames.
- No number of seats keeps a material in a light skin at 60 frames a
  second with the thirty on screen: one alive holds 60 (GPU process 25.8%
  Fluffy, 27.7% Glass, the second run), eight already fall to 34 and 29, twenty to 23 and
  27, thirty to 18 and 26. Every live canvas makes the compositor draw
  again the drop shadow of the canvases near it (`--mascot-filter`,
  `styles.css`). #5414 made a material at rest a painted still, so only the
  live ones still do.
  In a window of the usual height the light skins hold 60 (the first
  table).

Whose shadow is drawn once (#10188). A filter around something that moves is
blurred again on every frame, so these draw the light skins' shadow
themselves, blurred once and moved with the body (`mascot-shadow.ts`,
`OwlShadow.tsx`): the owl; a shape in the sidebar in any skin, at rest or
waiting; Bunbu, Shiba, Grump, Ogre, Frog and Crab up to 48 px and at rest.
Still under the filter, each named in
`src/lib/mascot-moving-filter.dom.test.ts`, which refuses any other: Trombi, a
shape in Fluffy or Glass, a shape at work, a shape of 88 px and up or on a
skin's card, a character over 48 px or in another mood, the Glitch skin's
large look, the profile page's mascot and the desktop mascot.

Covered by
`scripts/testing/sidebar-mascot-quality.e2e.test.ts` (a real browser at a
device pixel ratio of 2: sharpness, motion, reduced motion, the seats in
windows of the usual height with the account menu closed, in a tall one and
in a closed drawer), `shape-alive.test.ts`, `shape-alive.dom.test.ts` (a
shared seat, no margin, no turn while hidden) and
`SidebarMascotAvatar.fill.test.ts`.

### The mascot picker (#5369)

How a bot's look is chosen on the desktop, modelled on the picker of the
open-bot-avatar site (0.5.1). There is no Appearance window and no preview:
a click on the bot page's mascot (or the Appearance row of its settings)
opens a small panel anchored under the mascot (`MascotPickerPopover.tsx`),
and the mascot above it changes as one picks. Every pick saves at once.

- Two tabs, Bot and Characters (the owl, Trombi, Bunbu, Shiba, Grump,
  Ogre, Frog, Crab), and a gear at their right: "Eyes follow the pointer"
  and "Motion" (System, Reduced, Full; `mascotLook.motion`).
- A grid, five to a row, in the bot's colour and material, the worn mascot
  outlined, names as tooltips. A locked character keeps its padlock and its
  tooltip names the achievement; Shapes locked puts the padlock on every
  shape. The thumbnails are stills and the one under the
  pointer comes alive: fifty live mascots cost too much (opening about two
  seconds in Fluffy and Glass, one engine canvas each; measured by
  `scripts/capture/mascot-picker.mjs`).
- Generate and Upload are not in this picker (#6416). A definition the bot
  already wears, when it is not a catalog shape, stays a tile of its own on
  Bot. The phone's appearance pane still generates a definition and still
  imports one, and that pane also holds picture generation and a photo.
- Two pills of icons, no text: the material (flat, fluffy, glass, then a
  last segment that opens the character's skins by rarity, with padlocks and
  the line that names the achievement) and the mood (neutral, happy). A
  character that is not a shape gets its skins only. A control that does not
  apply is absent, never greyed. The icons are the upstream drawings; their
  small move on hover and on a pick is this app's own (upstream's are still).
- One colour row: eleven quick colours, the free colour ring
  (`mascotLook.bodyColor`, any `#rrggbb`; `bot.color` takes the nearest named
  colour for the banner and accents) and the arrow back to the colour the
  panel opened on. The 63 colours of the palettes are no longer listed: a bot
  wearing one keeps it and sees it on the ring.

The rules (what shows, what a pick saves) are in `mascot-picker.ts`, the
drawing in `MascotPicker.tsx`, the skins in `skin-catalog.tsx`. A look read
with a key this build does not know keeps everything else
(`botMascotLook`, `MascotLook` on the phone); a write stays strict.

On iPhone and iPad the right-panel mascot anchors the SwiftUI picker.
Bot and Characters pick from the existing catalog, with skins by rarity
and the shape's material and eyes beside the color swatches. Generate uses
the bot's shape generator and also offers picture generation when configured.
Upload accepts a shape definition or a photo. Picks write through the bot
profile route. Reset restores the color, skin, look and avatar framing
captured at opening, including the previous photo if it changed.

### Files

| What | Where |
|---|---|
| Geometry (radii, faces, skins) | `shared/mascot-geometry.json` |
| Portable definition schema | `shared/shape-avatar-def.ts` |
| A shape definition a bot already wears (#4160) | `shared/engine-avatar-def.ts`. The desktop picker no longer imports one (#6416); the phone's appearance pane still does. |
| The mascot picker (#5369) | `src/components/floating-bots/MascotPicker.tsx`, `MascotPickerPopover.tsx`, `mascot-picker.ts`, `mascot-picker.css`, `skin-catalog.tsx`, `scripts/capture/mascot-picker.mjs` |
| Object presets (bodies and eyes read from `mascot-geometry.json`) | `shared/shape-avatar-presets.ts` |
| Generate from a description | `shared/shape-avatar-generate.ts`, `server/media/shape-avatar.ts` |
| Drawing (the engine's definitions, still and live) | `src/components/shape-avatar.ts`, `ShapeMascot.tsx`, `shared/shape-avatars.json`, `third_party/open-bot-avatar/` |
| Reference engine for the phone (volume, motion, moves) | `src/components/shape-engine.ts`, `shape-volume.ts`, `shape-motion.ts`, `shape-moves.ts` |
| Generate a new shape (dev only, not in the UX) | `scripts/generate-shape.mjs`, `docs/design/shape-generator.md` |
| Phone | `ios/Sources/CompanionCore/ShapeEngine*.swift`, `ShapeMascotView.swift` |
| Captures and cost measure | `scripts/capture/shape-mascots.mjs` |
| States and look settings (#5349) | `src/lib/mascot.ts` `agentStateForBot`, `shape-avatar.ts` `enginePose` and `stateStill`, `shape-material.tsx`, `scripts/capture/mascot-picker.mjs` |
| Sharp and alive in the sidebar (#5404) | `Avatar.tsx` `avatarFillBox`, `shape-alive.ts`, `SidebarMascotAvatar.tsx`, `scripts/capture/sidebar-mascot-quality.mjs`, `scripts/testing/sidebar-mascot-quality.e2e.test.ts` |
| Screenshots (before #4145) | `docs/screenshots/shapes`, `docs/screenshots/shape-engine-v2` |
| Say and sprout fix (#2981): before/after, rest and orbit move | `docs/screenshots/shapes-say-sprout` |
| Sprout restored and say mascot look (#3104): before main and after, rest and move | `docs/screenshots/shapes-regression-2026-11-09` |

### Turned by hand (#5384)

Where a shape is drawn large (the bot page's hero, which is also the mascot
picker's preview, and the avatar card: the bot panel's avatar, a new bot's
and the Identity section's), the person turns
it as on the open-bot-avatar site's stage, with that stage's own figures
(`floating-bots/mascot-turn.ts`): a drag turns the body (0.011 rad a pixel
across, 0.009 up, the pitch held within 0.9 rad, the gaze held meanwhile), the
arrow keys turn it by 0.2 rad (0.6 with Shift), Home, 0, Escape, a double
click or the Reset view button bring it back over 420 ms (at once under
reduced motion). Keys 1 to 6 preview one of the six states until the mascot
loses the focus (never stored: a bot's state follows its activity), M changes
the mood. A press that moved less than 4 px stays a click and opens the
picker. A glass body has the engine site's tinted glow under it.

The stage is a React context (`shape-stage.ts`) that `use-mascot-turn.tsx`
provides and `ShapeMascot.tsx` reads; a body in a material hands the view to
the engine (`shape-material.tsx`, `canvasOptions`). On a stage a reduced
mascot stays the moving drawing (the engine's reduced motion: no idle life,
but it turns and its eyes follow); off a stage it is the still image, as
before. Small thumbnails, the desktop mascot and the characters that are not
shapes are never turned. Covered by `mascot-turn.test.ts`,
`mascot-turn.dom.test.ts` and `shape-stage.test.ts`; captured by
`scripts/capture/mascot-turn.mjs`.

#### Turned by hand: every gesture

One row per gesture and state, one test per row, named by the row's id.
"Site" is the open-bot-avatar site's stage (`apps/site/src/studio/Stage.tsx`,
0.5.1); "page" is what the bot page did before the mascot was turned by hand
(a click on the mascot toggles the picker, Escape closes the picker, then the
page). The stage is the mascot and its Reset view button, in one wrapper
(`[data-mascot-turn]`); on the site the button is inside the stage, so the
keys and the focus treat the two as one. Two rules hold on every surface that
holds the mascot (the bot page, the bot panel, the New bot window, the
creation wizard):

- Escape: it closes what it closed before, only when the mascot has nothing
  to cancel (a turn, a previewed state). The mascot takes a key by preventing
  its default, and whatever holds the mascot leaves a taken key alone.
- Focus: the focus of the stage is the mascot's. The Reset view button, which
  hides once the mascot faces front, never takes the focus from a press (the
  mascot has it from the press on) and hands over a focus the keyboard gave
  it before it hides. The pointer lands on the button that holds the mascot,
  never on the drawing inside, which is redrawn as it moves.

Tests: H is `floating-bots/mascot-turn.dom.test.ts`, P is
`bot-profile/BotProfilePage.dom.test.ts`, C is `BotProfileAvatarCard.test.ts`,
W is `mascot-escape-hosts.dom.test.ts` (the real bot panel and the real New
bot window, mounted).

| Id | Gesture | State | What happens | From | Test |
|---|---|---|---|---|---|
| G01 | Click | front, picker closed | the picker opens at once | page | P |
| G02 | Click | front, picker open | the picker closes at once | page | P |
| G03 | Click | turned, picker closed | the picker opens once 250 ms passed with no second click; the mascot stays turned | page, the wait is ours | P |
| G04 | Click | turned, picker open | the picker closes after the same wait; the mascot stays turned | page, the wait is ours | P |
| G05 | Double click | front | two clicks, as before: the picker toggles twice | page | P |
| G06 | Double click | turned, picker closed | front again; the picker never opens | site | P |
| G07 | Double click | turned, picker open | front again; the same picker stays, on its tab | site | P |
| G08 | Two clicks that are no double click | turned | two clicks: the first played when the second comes, the second after its wait | page | H |
| G09 | Drag (4 px and more) | picker closed | turns by 0.011 rad a pixel across and 0.009 up; opens nothing | site | P |
| G10 | Drag | picker open | turns; the same picker stays, let go on the mascot, over the panel or outside | site | P |
| G11 | Press that moved less than 4 px | any | a click (G01 to G04) | ours | H |
| G12 | Press let go where the mascot does not see it (it left before moving 4 px over it) | any | the press is over: nothing turns, and the pointer coming back turns nothing | ours (the site's stage holds the pointer from the press, so it turns) | H |
| G13 | Drag begun outside, ended on the mascot | picker open | the picker closes at the press; nothing turns | page | P |
| G14 | Right button | any | turns nothing | site | H |
| G15 | Press during the way back | coming back | the way back stops where it is | site | H |
| G16 | Arrow keys | focus on the mascot | 0.2 rad, 0.6 with Shift, the pitch within 0.9 rad; the picker untouched | site | H |
| G17 | Home | turned, picker open | front again; the same picker and the page stay | site | P |
| G18 | 0 | turned, picker open | as G17 | site | P |
| G19 | Escape | turned, picker open | as G17 | site | P |
| G20 | Escape, Home, 0 | turned, picker closed | front again; the page stays | site | P |
| G21 | Escape | front, picker open | the picker closes, the page stays, the focus is on the mascot | page | P |
| G22 | Escape | front, picker closed, nothing previewed | the page closes | page | P |
| G23 | Home, 0 | front | left to the page | site | H |
| G24 | 1 to 6 | focus on the mascot | previews idle, thinking, working, waiting, blocked, done; said to a screen reader; stores nothing | site, the preview is ours | H |
| G25 | Escape | a state is previewed | the preview is dropped (with the turn if turned); the picker and the page stay; Home and 0 leave it | ours | H, P |
| G26 | M, Shift+M | focus on the mascot | the mood changes and is stored, as the picker's pill does; where it cannot be stored the key is left alone | site | H |
| G27 | Enter, Space | focus on the mascot | a click at once, front or turned | page | H |
| G28 | A digit or M with Ctrl, Meta or Alt | any | left to the app | site | H |
| G29 | Tab | turned, at rest | mascot, then its Reset view button; facing front the button is hidden and out of the Tab order | site | H |
| G30 | Reset view button | turned, picker open | front again; the same picker stays; the focus goes to the mascot | site, the focus is ours | P |
| G31 | Reset view button | turned, picker closed | front again; nothing else pressed; the focus goes to the mascot | site, the focus is ours | H |
| G32 | Escape after G30 | front, picker open | the picker closes and the page stays; the next Escape closes the page | page | P |
| G33 | Keys after G31 | front, picker closed | the mascot has the focus: its keys work, Escape as G20 or G22 | page | P |
| G34 | Enter, Space on the Reset view button | turned | its click (G30, G31) | site | H |
| G35 | The mascot's keys on the Reset view button | turned | as on the mascot (arrows, Home, 0, Escape, 1 to 6, M); the mascot takes the focus | site | H |
| G36 | Escape on the Reset view button | turned, picker open or closed | front again; nothing closes; the focus goes to the mascot | site | P |
| G37 | Focus leaving | a state is previewed | the preview lasts between the mascot and its button, ends when the focus leaves both | ours | H |
| G38 | Escape in the panel | picker open | the picker closes; the focus goes back to the mascot that opened it | page | P |
| G39 | Escape in the panel | turned, picker open | the picker closes; the mascot stays turned | site (keys are the focused stage's) | P |
| G40 | Press outside | turned, picker open | the picker closes; the mascot stays turned | page | P |
| G41 | Escape | a new bot's avatar, turned or previewing a state | front again, the preview dropped; the New bot window stays; with nothing to cancel the next Escape closes it, as before | site | C, W |
| G42 | Escape | a new bot's avatar, front, its picker open | a shape: the picker closes alone (before, the key went to the window around it); another character: the key goes where it went before | ours | C, W |
| G43 | Reset view button, then Escape | a new bot's avatar, its picker open | front again, the same picker, the focus on the avatar; Escape closes the picker alone, the window stays | site, page | C, W |
| G44 | Every gesture above | the bot panel's avatar (64 px, filled to its box) | turned like the others; a click opens the bot's page, a right click its menu, as before; at rest it is the still image it was, the moving drawing only while turned, dragged or previewing | site; the still at rest is ours | C, `shape-stage.test.ts` |
| G45 | Any | a picture, a character that is not a shape, a thumbnail | not turned | page | H, `shape-stage.test.ts` |
| G46 | The look changes | turned | another character faces front; the shape comes back facing front | ours | H |
| G47 | Double click on the Reset view button | turned, picker open or closed | one way back and nothing else: the second click, which lands on the mascot once the button is gone, is no click; the picker stays as it was | site | H, P |
| G48 | Tab during the way back | coming back | the button is still shown but out of the Tab order; a focus on it when it hides goes to the mascot, so Escape then closes the picker, not the page | ours | H, P |
| G49 | Escape | the bot panel's avatar, turned or previewing a state (from the mascot or its Reset view button) | front again, the preview dropped; the panel stays; with nothing to cancel the next Escape closes the panel, as before | site | W |
| G50 | Press on the Reset view button, held while it hides | turned or coming back | the mascot has the focus from the press on, never the button; the button hiding under the press strands no focus, so Escape then closes the picker, not the page | ours | H |
| G51 | Click or double click held as a hand holds it (40 ms and more) | the avatar card (the bot panel, a new bot), at rest, turned, full or reduced motion | it arrives: the pointer lands on the button, never on the drawing, which is redrawn as it moves | page | C |
| G52 | Click | the avatar card, a shape that moves | the mascot is poked as before (it winks), and the click is one click on the avatar; the button hands its click on to the drawing, which the pointer no longer reaches | page | C |

Ours (an agent's choice), not settled by the site or the page: the 4 px of
G11 and the press that leaves before them (G12); the 250 ms of G03 (a double
click slower than that toggles the picker once, then brings the mascot back);
the previewed state and its Escape (G24, G25, G37); the focus handed to the
mascot (G30, G31, G35, G48, G50); Escape closing a new bot's picker alone
(G42); the bot panel's avatar kept a still image at rest (G44). At rest the
bot panel's avatar is the picture it was, with two differences that come with
being turned: the open hand as its cursor (it was the pointing hand) and the
stage's description for a screen reader.

## HD mascots (painted art, pilot: Shiba)

A character may ship painted art beside its vector drawing. Only the Shiba
does for now; every other character, the Trombi and the Shapes included, is
unchanged. Settings > Appearance > Mascots > "HD mascots" ("Mascottes HD",
"Mascotes HD"; key `sagax.hdMascots.v1`, `on` or `off`, absent is on) turns
the art on or off for the person, everywhere, live, and travels with their
preferences on an organization server. The row shows only while a character
has HD art (`HD_CHARACTERS`). A bot can set it with `sagax_settings`
(`appearance.hdMascots`).

**Files.** `src/components/hd-mascots/manifest.ts` (manifest type, state
mapping, asset choice), `shiba-hd.ts` (the Shiba's manifest),
`HdMascot.tsx` (`HdMascot`, `HdOrVector`), `src/lib/hd-mascots-preference.ts`,
assets in `src/assets/mascots/shiba/` built by
`scripts/mascots/build-hd-mascot.py` from the art pack (stills from its
transparent PNGs; loops from its opaque MP4 clips, each frame matted with
rembg so the dog sits on any surface, soft at the fur; 256 px squares, one
framing and feet line for every asset). Loops are animated WebP with alpha
(WebM with alpha is not decoded by Safari, and an `<img>` needs no player);
the walk is cut to one repeating stride, the sad clip plays once and rests
lying down. About 4.3 MB in all.

**Where it draws.** `BotAvatar` (every bot avatar of the app) and the
desktop mascot (`ShibaRender`, `ShibaThumb`) wrap the vector Shiba in
`HdOrVector`. Skins and the bot color do not tint painted art: they apply to
the classic look. The skin pickers keep the vector look.

**Mapping.** An app state (`MausState`) or a desktop clip and pose becomes
a loop or a still (`HD_STATE_MAP`, `hdKeyForActivity`):

| App state | HD art |
|---|---|
| idle, spawning | idle loop |
| walking (desktop walk, fly, return, scuttle) | walk loop |
| celebrate, bouncing; desktop jump, hop, dance | jump loop |
| desktop turn, spin, backflip | turnaround loop |
| happy, excited; desktop wag | happy loop |
| sad | sad clip (plays once) |
| thinking, working, writing, loading, uploading, curious, progress, orbit | thinking still |
| sleeping, waking, drowsy, bored, powering-down | sleepy still |
| surprised, scared, notifying, alerting, dragging | surprised still |
| angry | angry still |
| confused | confused still |
| laughing | laughing still |
| shy | love still |
| playful | wave still |
| proud | front view |
| suspicious | sitting pose |
| searching, radar | three-quarter view |
| listening, humming, dictating, sending, receiving | neutral still |

The thinking and writing indicators of the avatar and the desktop mascot
are drawn around the mascot and stay as they are. A still breathes a little
while motion is allowed.

**Motion and size.** A loop plays only when the avatar is animated, its box
is 48 px or more and neither the system nor Settings > Accessibility asks
for reduced motion; otherwise the loop's still shows (`loopStill`). Under
48 px the still is cropped to head and shoulders, as the vector bust.

**Loading.** Nothing downloads until a mascot draws it (`loading="lazy"`).
The vector Shiba fills the same box until the first asset decodes, so there
is no blank and no layout shift; the next asset of a change of state loads
hidden behind the shown one and swaps in once decoded. A loop that fails
falls back on its still, a still that fails on the vector drawing, for good.

**Phones.** iOS also supports HD Shiba with the preference enabled by default
(see [the iOS tests](../ios/Tests/CompanionCoreTests/HdMascotTests.swift)).

**Checks.** `src/components/hd-mascots/hd-mascots.test.ts` (manifest,
mapping, asset choice, fallback, switch on and off),
`src/components/settings/HdMascotsRow.test.ts`. Screenshots:
`node scripts/capture/hd-mascots.mjs --out <dir>` (gallery
`src/gallery/hd-mascots.html`).
