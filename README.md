# ECHOES OF THE HULL

A WebXR co-op horror shooter for 1–3 players (Meta Quest browser). It's built with three.js and needs no build step.

## Hosting (GitHub Pages)
1. Upload **all the files in this folder** (24 files, no subfolders) to the root of a GitHub repository.
2. In the repository, open **Settings → Pages** and deploy from the `main` branch, `/root`.
3. On the Quest, open `https://<you>.github.io/<repo>/` in the Meta Quest Browser and press **ENTER THE HULL**.

WebXR only works over HTTPS, and GitHub Pages serves HTTPS. Opening `index.html` straight from disk won't work.

## Spawn hangar
You now spawn in the big hangar corridor (your `Corridor.obj`) at its sealed end, with a dagger on a bench in front of each player. A few seconds later a swarm of biomech spiders pours in. Fight through them, then go through the airlock door into the rest of the hull.

## Flow
- **Landing page.** Animated sci-fi pipes and machinery sit behind the **ENTER THE HULL** button.
- **Airlock spawn room.** A crew terminal sits in front of you with a keypad of **1–5**.
  - **Solo:** press **READY**.
  - **Crew (up to 3):** one player presses **HOST CREW** and gets a 4-digit code made of the digits 1–5. The others type that code on the 1–5 keypad and press **JOIN CREW**. When everyone has pressed **READY**, the mission launches.
  - To use the terminal, point and pull the trigger, or poke the screen with your fingertip.
- **The hull.** The level is assembled from the `scifienv.fbx` kit pieces: its corridor sections, floor tiles, crates, tanks and handrails. Each mission gets a new random layout with random turns, dead-end nests and random spawns. Every crew member gets one sci-fi dagger, laid out in front of them. The QuadBlasters (one per player) wait in an armory partway through the hull. You win when every alien is dead.

## Controls (VR)
| Input | Action |
|---|---|
| Left stick | Move, with momentum. Click the stick to sprint (uses stamina; under 20% you slow down and breathe hard). |
| Right stick | Turn (weighted: eases in and out) |
| Grip | Grab a weapon, spider, spider leg, handrail or wall. Release a weapon near your chest or hips to holster it. Grab a rail or wall and move your hand to push or pull yourself (climb onto crates). |
| Trigger | Fire the QuadBlaster. Your index finger rests along the frame until you touch the trigger. |
| A / X | Flip the knife between forward grip and reverse (ice-pick) grip |
| B / Y, or flick your wrist down hard | Dump the blaster's heat (pneumatic vent + steam) |
| Grip with the off-hand on the blaster | Two-handed support grip: steadier aim and less recoil |
| Off-hand on a wall or rail while firing | Braced. Recoil won't push you back or spin you. |

A wrist computer on your left forearm shows suit integrity, hostiles left, plasma shots or cooldown, and your current objective.

Desktop preview (no headset): WASD + mouse to move and look, Shift to sprint, click to fire or stab, E/Q to grab with the right/left hand, R to flip the knife grip, V to vent the blaster.

## Enemies
- **BioMech spider** (most common). Spiders scurry with walk and run gaits and leap at your face. If one latches on, it suffocates you until you or a teammate grab it and pull it off. You can catch them mid-air. A held spider is gripped from the back. Grab a leg with your other hand and pull to rip it off, which leaves stretchy strings of green goo. Plasma eradicates a spider instantly: it ragdolls and a pool of dark green blood spreads around it. The knife cuts spiders in half, with gore.
- **Skeleton** (rarer). It walks toward you, charges, and swings at you. Block the swing with your knife or blaster to throw sparks. Each plasma bolt stuns it and knocks it back, and it takes four bolts to kill. When it dies, its bones fly everywhere.

## Weapons
- **QuadBlaster.** Black and scuffed, with bright orange coils. It fires orange plasma bolts. It holds 20 shots, then overheats for a 5-second cooldown. Recoil follows Newton's third law and pushes you back and spins you unless you're braced. The barrel is front-heavy: aiming one-handed droops the muzzle and builds wrist tremor over time.
- **Sci-fi dagger.** Dense and well balanced. It has forward and reverse grips and cuts by blade speed.
- **DXF plasma SMG (hangar defence only).** It sits on the weapons crate in front of the airlock door at the end of the spawn hangar, one per player, with spare plasma canisters beside it. The spider swarm holds off until someone picks one up, or 35 seconds pass. A biometric lock means it only fires inside the hangar. Carry it out and it is recalled to the crate. Drop it outside and it returns to the crate.
  - **Recoil and spread.** One-handed, the muzzle climbs and walks sideways. Grab the vertical foregrip with your off-hand to cut recoil by 70%. Holding the trigger builds thermal bloom, which widens the spread cone and adds barrel vibration. The accelerator rails reciprocate and both controllers pulse with every shot.
  - **Heat.** The coils, barrel shroud and chamber window glow from cyan to molten orange as heat builds. At 100% the trigger locks, and the side vents pop open with a pneumatic hiss and steam. Heat can also jam it.
  - **Clearing.** Grab the charging handle on the left of the receiver with your off-hand and pull it back to rack it. Racking clears jams and purges heat, so the handle is also the cooling lever.
  - **Controls.** A/X toggles the fire selector between full-auto and 3-round burst. B/Y releases the canister, which drops out smoking. Bring a fresh canister to the port and it snaps in with a magnetic lock. The glowing canister drains and bubbles as you fire.
  - **Reflex sight.** The holographic reticle turns amber, then flashes red, and its ring shrinks as heat climbs or ammo runs low.
  - **Bolts.** Comet-shaped bolts with a white-hot core, a turbulent aura, a jagged tail and a helical wobble. They shed embers in flight and snap as they pass walls and enemies. Every third bolt carries a light, and the muzzle light flickers.
  - **Impacts.** Bolts leave molten pockmarks and raking sparks on walls. Direct hits throw ichor splash droplets. On a shallow hit, there's a 30% chance a bolt ricochets off the skeleton's steel arm. Spiders take two hits.
  - **Sound.** Each shot zips and cracks. A turbine hum climbs in pitch while you fire and winds down with cooling ticks.
  - **Model.** The gun uses your `Plasma_Gun.obj`, uploaded to the repo as `plasma_gun.obj`. Its drum is the removable plasma canister. The surfaces are procedural, because the `textures.rar` couldn't be unpacked here: polymer frame, stippled rubber grip, brushed and heat-blued barrel with soot, scuffs, and glowing coil bands. Upload the textures as a `.zip` and they can replace these.
  - **Desktop preview.** R toggles the selector, V releases or reloads the canister, F racks the handle, and Q toggles the foregrip.
- Both weapons collide with walls, and so do your hands. You can brace the blaster frame against a pipe or wall corner to steady it.

## Robot arm
Each player has a 50% chance to spawn with the cybernetic arm from `RoboterarmsBlender-2.82a_High-Poly.blend`, with procedural metal textures. The forearm and palm come from your model. The fingers are procedural so they can curl around grips.

## Notes
- The FBX files reference texture PNGs that weren't included, so every surface uses procedural textures generated in code.
- The spider and skeleton FBX files are rigged but contain no animation clips. Walk, run, leap, swing, stun and death motion are all animated procedurally on their bones.
- The astronaut GLB had no rig. It was auto-rigged (hips, spine, arms, legs) and compressed from 33 MB to 2.5 MB. Remote crewmates appear as this astronaut, with walk/run animation and arm IK that follows their real hands.
- Multiplayer is peer-to-peer through PeerJS's public broker, with the host acting as the authority. All sound is synthesized live with WebAudio, positioned in 3D, with hull reverb.
