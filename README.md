# ECHOES OF THE HULL

A WebXR co-op horror shooter for 1–3 players (Meta Quest browser). It's built with three.js and needs no build step.

## Hosting (GitHub Pages)
1. Upload **all the files in this folder** (24 files, no subfolders) to the root of a GitHub repository.
2. In the repository, open **Settings → Pages** and deploy from the `main` branch, `/root`.
3. On the Quest, open `https://<you>.github.io/<repo>/` in the Meta Quest Browser and press **ENTER THE HULL**.

WebXR only works over HTTPS, and GitHub Pages serves HTTPS. Opening `index.html` straight from disk won't work.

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
| Left stick | Move. Click the stick to sprint. |
| Right stick | Snap turn |
| Grip | Grab a weapon, spider, spider leg or handrail. Release it near your chest to holster it. |
| Trigger | Fire the QuadBlaster. Your index finger rests along the frame until you touch the trigger. |
| A / X | Flip the knife between forward grip and reverse (ice-pick) grip |
| B / Y | Vent the blaster early |
| Grip with the off-hand on the blaster | Two-handed support grip: steadier aim and less recoil |
| Off-hand on a wall or rail while firing | Braced. Recoil won't push you back or spin you. |

A wrist computer on your left forearm shows suit integrity, hostiles left, plasma shots or cooldown, and your current objective.

Desktop preview (no headset): WASD + mouse to move and look, Shift to sprint, click to fire or stab, E/Q to grab with the right/left hand, R to flip the knife grip, V to vent the blaster.

## Enemies
- **BioMech spider** (most common). Spiders scurry with walk and run gaits and leap at your face. If one latches on, it suffocates you until you or a teammate grab it and pull it off. You can catch them mid-air. A held spider is gripped from the back. Grab a leg with your other hand and pull to rip it off, which leaves stretchy strings of green goo. Plasma eradicates a spider instantly: it ragdolls and a pool of dark green blood spreads around it. The knife cuts spiders in half, with gore.
- **Skeleton** (rarer). It walks toward you, charges, and swings at you. Block the swing with your knife or blaster to throw sparks. Each plasma bolt stuns it and knocks it back, and it takes four bolts to kill. When it dies, its bones fly everywhere.

## Weapons
- **QuadBlaster.** Black and scuffed, with bright orange coils. It fires orange plasma bolts. After 5 shots it overheats and has a 10-second cooldown. Recoil follows Newton's third law and pushes you back and spins you unless you're braced. The barrel is front-heavy: aiming one-handed droops the muzzle and builds wrist tremor over time.
- **Sci-fi dagger.** Dense and well balanced. It has forward and reverse grips and cuts by blade speed.
- Both weapons collide with walls, and so do your hands. You can brace the blaster frame against a pipe or wall corner to steady it.

## Robot arm
Each player has a 50% chance to spawn with the cybernetic arm from `RoboterarmsBlender-2.82a_High-Poly.blend`, with procedural metal textures. The forearm and palm come from your model. The fingers are procedural so they can curl around grips.

## Notes
- The FBX files reference texture PNGs that weren't included, so every surface uses procedural textures generated in code.
- The spider and skeleton FBX files are rigged but contain no animation clips. Walk, run, leap, swing, stun and death motion are all animated procedurally on their bones.
- The astronaut GLB had no rig. It was auto-rigged (hips, spine, arms, legs) and compressed from 33 MB to 2.5 MB. Remote crewmates appear as this astronaut, with walk/run animation and arm IK that follows their real hands.
- Multiplayer is peer-to-peer through PeerJS's public broker, with the host acting as the authority. All sound is synthesized live with WebAudio, positioned in 3D, with hull reverb.
