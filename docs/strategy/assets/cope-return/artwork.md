# COPE art and audio production notes

These are new, AI-generated illustrations and environmental sound effects for the iOS redesign. The app uses static local images, a hand-drawn interactive SwiftUI body figure and eight bundled recordings. There is no generative model in the app. The geographical descriptions are artistic references. These are imaginary views.

The app and walkthrough use [Figtree](../../../../apps/ios/Packages/DesignSystem/OFL-Figtree.txt) and [Fraunces](../../../../apps/ios/Packages/DesignSystem/OFL-Fraunces.txt) under the SIL Open Font License 1.1. The iOS acknowledgements and the single-file walkthrough include both original notices.

## Raised C icon

The [iPhone icon](../../../../apps/ios/COPE/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png) in 0.2.3 comes from an edit of the blue icon in 4b7a2fa using the built-in OpenAI ImageGen tool. The opaque square was resized to 1024 × 1024 pixels for the app catalogue.

### Using the mark in COPE

Use [CopeBrandMark](../../../../apps/ios/Packages/DesignSystem/Sources/DesignSystem/Components/CopeBrandMark.swift) for the raised C, [CopeWordmark or CopePageHeading](../../../../apps/ios/Packages/DesignSystem/Sources/DesignSystem/Components/CopeBrand.swift) for headers. Update the single `AppIcon.appiconset/icon-1024.png` source to change all of them. The [app and widget build phases](../../../../apps/ios/project.yml) each package a 288-pixel copy, enough for the 96-point onboarding mark at 3×. Keep the original square. The component supplies continuous corners at display size.

The adjacent text provides the spoken name. Keep personal initials on the profile and keep functional symbols for mood, morning reminders, sleep guidance and Today navigation. For tinted and Lock Screen widgets the component isolates the white letter using the low red channel of the blue field. If the palette changes, check the mask and the rendered attachments in \`BrandMarkTests\`. Verify both appearances, compact widths and large text.

### Final edit prompt

> Edit the supplied COPE app icon. Output a single opaque, full-bleed 1024 × 1024 square iOS app icon. Preserve the reference's uninterrupted blue gradient from medium azure in the upper left to deep cobalt navy in the lower right. Use the same single distinctive serif C letterform, its rounded ball terminal, elegant thick left stroke and open tapering foot. Enlarge the C substantially to about 70% of the canvas height, and center it optically, both vertically and horizontally. Make this C beautifully neumorphic, like a raised, softly sculpted white porcelain relief coming out of the blue surface, with a crisp white face, luminous upper-left bevel, pale ice-blue sidewall and a real, soft deep-blue contact shadow cast toward the lower right. Preserve a clean high-contrast silhouette that reads instantly even at 40 pixels. Gentle tactile depth, restrained, coherent lighting, very refined typography. Nothing else. No outer tile or border, no rounded canvas corners, no letter besides C, no extra shapes, no texture or patterns, no mockup, no watermarks.

## Illustration sources

OpenAI ImageGen produced ten day and night pairs and four individual indoor night scenes. The daylight original was used as the reference for each individual night variation. JPEGs were prepared for mobile consumption. The series is credited in the gallery. No private text, patient information, location or health readings were used to make these works.

The five offline pairs live in [FeatureToday resources](../../../../apps/ios/Packages/FeatureToday/Sources/FeatureToday/Resources/Lake/). Still water uses Day.jpg and Night.jpg. The other filenames start with Coast, Garden, River and Pines. The other five pairs are in the [downloadable catalogue](../../../../apps/api/public/landscapes/index.json) under content digests. This file records the original prompt components for anyone extending the collection. See [publication and checks](../../COPE-RETURN.md#publishing-landscapes).

### Still water

Daylight prompt

> Use case: illustration-story. Create one singular full bleed LANDSCAPE 3:2 illustration for an elegant nature-based iOS wellness app. Full-frame artwork only. Art directed contemporary Japanese woodblock print meets delicate editorial gouache screen print with toothy paper grain, quiet airy, human-made, collector-quality. A luminous still alpine lake at sunrise in the Pacific Northwest, mist spreading across the lake. A large perfectly round pale apricot gold sun at 65% width and 38% height above a notch in atmospheric layered jade blue-green mountain silhouettes, gold flecks of light reflected on the lake, tiny V of three swifts. In lower right middle at 60% width and 69% height the focal point: one small vivid vermilion red-orange canoe with a single tiny relaxed paddler in a yellow jacket, moving gently left leaving narrow ripples. Dark rich deep petrol green foreground headlands of beautifully individually detailed tall fir trees framing both edges asymmetrically, sloping into softer distant eucalyptus green layers, no trees in middle, open water. Top third uncluttered luminous warm ivory peach sky fading to sea mist. Flat shapes and rich dry-brushed gradients with paper grain, lush sophisticated warm/cool contrast, not busy, poetic optimistic, no gloss. NO words or type of any sort, no logos, no border, no UI, no mockup, no split scene, no photographic or 3D look.

Night edit

> Use case: lighting-weather. Create a NIGHT companion to this illustration, for dark mode of an iOS app. Preserve the exact composition, aspect ratio 3:2 landscape, existing vintage travel gouache print quality, fir trees, tiny canoe and lake. Change the sun into a luminous pale honey full moon in a starry dark peacock blue sky. Sky deep indigo teal at the top, a scattering of subtle stars, a few horizontal pale misty streaks of peach near the horizon. Hills and mist are layers of luminous blue, petrol and dark teal. A golden trail of moonlight on deep turquoise lake with fine sparkles. Add a tiny warm glowing lantern on the bow of the same little red boat with person wearing yellow. Moody, serene, breathtaking, comforting not threatening. Full bleed no words no text no logos no frame.

### Series direction

Use the shared daylight direction followed by the daylight setting for the scene.

> Use case: illustration-story. Create a single full bleed horizontal LANDSCAPE 3:2 artwork, an original print in a series of quiet places for a beautifully art-directed iOS app. Contemporary Japanese woodblock print meets delicate travel gouache screenprint. Stunningly beautiful, painterly and graphic. Rich toothy paper grain. Layered cut shapes with subtle dry brushed gradient shading, atmospheric perspective, incredibly fine natural botanical and wildlife details like an artisan print. Palette of deep petrol green, hazy jade and warm apricot cream with pops of vermilion. Keep open breathing room in the center and upper third. The story of the picture belongs in the central horizontal band from 30% to 72% of height, its focal point just right of center. Asymmetrical scene, intimate, restful, natural. Full bleed, no border, no mockup, no text, no symbols, no panel divisions, no people, no lettering or labels, no gloss, no 3D. Scene:

Use the shared night direction and the corresponding night setting with the same scene as reference.

> Use case: lighting-weather. Make a matching NIGHT edition of this exact full bleed landscape 3:2 illustration for an iOS dark appearance. Keep the same angle, locations, intricate details, composition, timeless gouache travel print aesthetic and papery grain, but transform all the light and colors for a quiet night. Immersive palette of midnight peacock blue, deep teal, soft indigos and warm honey light. Restful, comforting, never ominous. Atmospheric perspective. No text or labels, no borders, no people, no daytime sun.

### Tidal pools

Bundled · Coast

> Oregon coast in a calm blue hour, overlooking a honey-colored sandy cove and turquoise tide pools foaming gently around distant rocky stacks. A single little beacon of a white lighthouse with a vermilion roof on the rounded promontory at 64% right. Dark teal heathers, ochre sea pinks framing the extreme bottom corners. A pale gold sun visible reflected in a winding trail on the shore. Far tiny swifts.

> Above an indigo and aquamarine ocean, a sliver of moon and the warm amber lamp of the lighthouse illuminate sleepy sea mist; a thin line of softly bioluminescent foam across the cove.

### Rain garden

Bundled · Garden

> Up close intimate tranquil Japanese garden seen from a veranda after rain. A small vermilion arched wooden footbridge to the right of center over a still jade pond, waterlily pads and blush flowers foreground, a beautiful spray of lush bamboo and irises with round droplets taking up the left edge. Ripples from soft rain on the pond. Seafoam and fresh celadon palette with diffuse apricot light, no sun.

> A few round amber garden lanterns catching reflections in the pond, faint blue silver light and fine drizzle on bamboo leaves. Intimate and quiet. A few soft raindrops make rings in the inky turquoise pond.

### Poppy meadow

Optional collection · Meadow

> An alpine midsummer wildflower meadow in the Dolomites, high viewpoint over soft rounded hills, close orange poppies and cornflowers silhouetted in foreground. On a hill at 62% width a tiny cream stucco cottage with terracotta roof next to an elegant Italian cypress. Slender pale violet peaks and a sky of big buttery soft clouds. A few swallows.

> A field of fireflies, deep ultramarine blue and gold, a touch of moonlight on indigo mountains and warm light coming from one of the tiny windows of the cottage.

### River bend

Bundled · River

> High view across wooded New England hills on an early autumn day, a wide S-shaped turquoise river winding into a misty valley. Rich vermilion maple branches and scarlet-gold leaves framing the right edge, luminous rolling russet hills merging into blue layered ridges of the distance. Geese in flight, no buildings.

> The quiet river shining pale silver in the moonlight. Make the orange leaves a muted warm red. A soft trail of stars and tiny wisps of fog.

### Cedar grove

Bundled · Pines

> From inside a redwood forest, sunlight shafts from upper right through silver tree trunks in mint fog. Delicate cedar boughs, golden light on moss, fern fronds framing a small winding ochre footpath. A tiny precisely drawn red fox, sitting in profile turned away at the right of center looking toward the clearing, with a single white-tipped bushy tail. The fox must be easily visible and very natural in its posture.

> Deep indigo forest by night, with gentle moonbeams filtering between silhouetted trunks. Little flecks of golden firefly light gathered around the path. Keep the fox subtle and rust-gold, asleep curled up on the moss.

### Desert bloom

Optional collection · Canyon

> A warm southwest high desert in bloom. A red sandstone arch at the right of center, dusty rose mesas, thin lavender layers of distant hazy mountains. Foreground blue green prickly pear cacti bearing glowing coral flowers, a single idle long-winged hawk in an empty apricot sky. A few wispy high clouds.

> A velvety clear desert night, with the heart of the milky way and a slim crescent, a soft glow of rose around the horizon, touches of moonlight defining rock shapes and the pale cactus flowers.

### Lemon terrace

Optional collection · Orchard

> Looking out from an Italian lemon grove on an Amalfi hillside over a pale azure bay. An exquisite leafy branch heavy with golden lemons arching down the left side, little white houses clinging to a lush dark promontory at right, one small white sail far out on still glittering water. A summer afternoon in Naples.

> A clear quiet Mediterranean night, lights of the town twinkling on the indigo bay, a trail of moonlight. A crescent moon, deep blue shadows. Warm honey highlights on a few lemons.

### Snowlight

Optional collection · Fjord

> Fresh snow between fjord and forest in Norway. Snowy slate-blue mountain peaks in the far distance with soft warm pink light on the tops. One single tiny vermilion traditional wooden cottage on a snowy bank surrounded by firs, its roof blanketed in snow. Perfect reflections in the glassy sound. A delicate powdering of snowflakes in the air, fresh and light.

> Arctic night with a luminous soft ribbon of sea green northern lights stretching above the peaks and reflected in the fjord. Cottage windows gleam amber. No sun.

### Heron pool

Optional collection · Marsh

> Intimate view of a placid marsh at first light. A single beautiful anatomically correct white egret in profile at right of center, standing in shallow water, long neck curved in an S, fine black legs, long yellow beak. Ochre reed seedheads and soft blue iris flowers frame the left. Reeds on distant bank melting into layers of jade mist over the water, pale sunrise reflection, a few ripples.

> A small scattering of stars and a slim crescent moon over the distant bank. A luminous white egret lit by pale cool light, silver ripples, luminous blue reflections and the occasional amber firefly.

## Crisis support illustration

Two matched offline 3:2 editorial ink-and-gouache sketches (`HugDay.jpg` and `HugNight.jpg`) are packaged in [FeatureToday resources](../../../../apps/ios/Packages/FeatureToday/Sources/FeatureToday/Resources/Lake/) solely for the Crisis support page (`SafetyPlanView` when showing urgent crisis contacts). Generated via Nano Banana for COPE, re-encoded in sRGB without metadata, and checked for realistic human proportions, five-digit hand anatomy, and light/dark appearance luminance contrast. They are excluded from the rotating landscape gallery, keeping the plan-first safety-plan view and locked screen unchanged.

### HugDay.jpg & HugNight.jpg

Daylight prompt

> Editorial ink-and-gouache sketch inspired by contemporary Japanese woodblock and delicate screenprint art on toothy warm ivory cotton paper (`#FAF8F2`). Gentle dark evergreen pine-ink contour lines (`#153736`) with airy, translucent gouache washes in sea glass (`#206E65`, `#DDEEE6`) and warm sun-peach apricot (`#D68A68`, `#F9E6D6`), framed by minimal sage botanical sprigs and generous open paper breathing room. Two clothed adults from mid-torso up in a quiet, dignified, comforting hug—relaxed shoulders, peaceful expressions, realistic head-to-shoulder proportions, and accurate five-finger hand anatomy resting gently on the upper shoulder. No text, no borders, no medical symbols, no UI.

Night edit

> Dark-appearance companion preserving the exact figures, pose, and verified anatomy on low-glare deep pine-peacock night paper (`#172F31` / `#0E2023`) with soft pale honey-ivory and sea-glass contour lines and a quiet warm lamplight wash.

## Indoor night illustrations

The four bedside illustrations are built into Sleep, independent of the landscape switch. Each used this art direction followed by the scene description.

> Use case: illustration-story. One full-bleed horizontal 3:2 illustration for a series of fine-art bedtime gouache prints. Quiet yet luminous, beautifully composed. A contemporary Japanese woodblock inspired screenprint with visible dry paper grain, cut shapes, soft atmospheric distance, intricate hand-painted details. Palette of deep petrol green shadows, midnight peacock blue, muted teal, soft indigo and honey lamplight. No bright glare. Prioritize the main motif in the middle-upper half of this wide composition; the very top and bottom edges and the lower left will fade away to dark in a mobile app. No text, no letters or numbers, no people or human figures, no borders, no watermark, no UI. Just the art.

### room-fan.jpg

> Last summer breeze. View from inside a peaceful seaside cabin at night. A lovely iconic mid-century mint-green metal table fan with delicate round safety grille on a wooden desk, placed right of center. Air stirs the thin sheer curtain. An open casement window frames a moonlit jade bay near the shoreline, dotted with pale amber lights and the tiny lights of a moored sailboat. Potted rosemary, blue ceramic water jug.

### room-hearth.jpg

> Hearth. A warm view of a timber cabin lounge at twilight with a low beautiful stacked stone fireplace softly glowing, right of center. Long banks of windows show sleeping pine trunks and far navy mountains outside. A book lying face down on an armchair next to an apricot patchwork quilt on the far left. Pale teal and terracotta, sleeping ginger cat in the foreground. Soft honey firelight reflected in a kettle.

### room-train.jpg

> Night train. From inside the inviting curved compartment of a vintage night train. A wide train window with a rounded upper edge frames the view of distant sleepy hillside village lights strung along a silvery river beneath a starry sky with an apricot crescent moon. The beautifully upholstered moss green seats on either side and a wood-edged small table between them with two closed books and an ivory cup. A brass-shaded lamp glows warm gold at right. Entire scene is still and quiet.

### room-window.jpg

> Rain on glass. From indoors at a shoji-inspired dark teal wooden picture window. Frame-filling glistening rain droplets and meandering trickles of water over the window catch tiny highlights. Beyond it an intimate hazy Japanese garden in indigo, hydrangeas and a glowing ochre stone lantern beside a dark reflective pool. A warm cup just peeks up from the wooden sill and delicate feathery fern fronds in the right corner.

## Environmental sound sources

OpenAI Sound generated 48-second stereo masters for Nature and 96-second stereo masters for Indoors. The production brief specified continuous environmental audio, without speech, music, abrupt events, announcements or audible introductions. These are synthesized soundscapes, with no external recordings. [The iOS sound files](../../../../apps/ios/COPE/Resources/Sleep/) are the runtime sources.

### ocean.m4a

> Peaceful ocean waves rolling onto a wide sandy beach at night, soft slow distant swells washing in and pulling back, gentle constant wash with long smooth swells, no big crashing waves, no gulls.

### rain.m4a

> Soft steady rainfall on a canopy of broad leaves heard from a sheltered window, intricate tiny drops evenly spread over a soft distant rain bed. No isolated loud drops, thunder or wind.

### river.m4a

> A quiet clear woodland river tumbling steadily over smooth stones heard from the bank, continuous bubbling stream with a soft full smooth current underneath and gentle rippling water.

### pines.m4a

> A soft, deep night breeze running through a dense stand of pine trees, velvety low shushing rustle of needles ebbing slowly, soothing soft wind without howling, gusts or creaks.

### fan.m4a

> Soft bedroom fan. Listen from bed to a small electric fan across a quiet room. A warm constant pillow of filtered air with a soft low motor whirr. Wide, even noise, no oscillation, no high whine, no rumble, no vibration.

### hearth.m4a

> Hearth. Listen to very softly smoldering embers across a small firelit room. Subtle warm low fire rustle, faint papery crackling with tiny delicate ticks, muted by distance and a thick rug. No pops, no sharp transients, no gusts, no bangs.

### train.m4a

> Night train. From a private, insulated sleeping berth, a very soft muffled wash of wheels gliding on smooth rails with a slow gentle sway, the quiet continuous hum of the carriage far underneath. Steady speed throughout. No voices, station, brakes, whistles, horns, door noises, bell, announcements or passing trains.

### window.m4a

> Rain on glass. Listen from indoors in a quiet bedroom, a delicate patter against a closed window, tiny beads of rain in gentle continual clusters over a low, distant smooth wash of rainfall. Even, intimate, no thunder, no wind, no big isolated drops.

### Loop preparation

For each 48 kHz stereo master, trim the ends, wrap the head under the tail with equal-power overlap, match the average level, limit the peaks gently, then export to AAC. The indoor edits also trim the very low frequencies and soften transients before leveling. The fireplace uses the gentlest peak limit. Peak and RMS values below are measured on the decoded files. They describe signal levels in dBFS. They cannot tell us a listener’s exposure at the ear.

| File | Source interval (s) | Overlap (s) | Loop (s) | RMS | Peak |
| --- | ---: | ---: | ---: | ---: | ---: |
| ocean | 0.10–47.95 | 2.65 | 45.2 | −29.2 | −13.6 |
| rain | 0.30–44.00 | 3.70 | 40.0 | −30.3 | −10.2 |
| river | 0.35–47.65 | 3.30 | 44.0 | −30.1 | −10.7 |
| pines | 1.20–47.60 | 6.40 | 40.0 | −29.2 | −12.0 |
| fan | 3.00–94.00 | 9.00 | 82.0 | −31.2 | −17.1 |
| hearth | 2.00–94.00 | 8.00 | 84.0 | −31.9 | −20.7 |
| train | 1.00–89.00 | 9.00 | 79.0 | −29.2 | −16.8 |
| window | 1.00–94.00 | 7.00 | 86.0 | −31.2 | −17.2 |

Auditioned openings, interiors and decoded joins. Some listeners may notice repetition during long sessions. Sound selections and their four indoor pictures are packaged together and require an app update to replace. Hardware testing should include a quiet room, wired and Bluetooth headphones, a disconnected route, a phone call, a locked device, app lock, and a complete timer cycle. Keep actual listening volume under the participant’s control.
