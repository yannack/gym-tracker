# 🎨 Exercise Posture Diagram Generation Guide

All exercise thumbnails in `src/img/exercises/<exercise-id>.webp` follow a strict, uniform visual specification so new physical-therapy or gym movements blend seamlessly into the dark-slate UI.

---

## 1. Master Image-Generator Prompt Template

Use this exact prompt structure (e.g., with Antigravity's `image-generator` / Nano Banana or Gemini image generation), substituting only the `<SCENE_DESCRIPTION>`:

```text
Minimalist flat vector instructional physical-therapy / gym exercise illustration on a solid dark slate background (#1e293b), landscape 4:3 framing with comfortable padding around the subject.

MANDATORY UNIFORM VISUAL STYLE:
- Solid dark slate background (#1e293b), flat vector instructional fitness/PT illustration, landscape 4:3 aspect ratio.
- Human athletic mannequin/silhouette rendered in clean bright cyan-blue (#38bdf8) with clear anatomical joint posture.
- Gym/PT equipment (bench, cable pulley, dumbbells, kettlebell, step box, medicine ball, floor mat, or 90-degree wall corner) rendered in muted cool steel-gray (#64748b).
- Subtle warm orange (#fb923c) highlight on the primary target muscles plus a thin clean orange directional arrow showing the movement direction (or isometric hold alignment).
- STRICTLY NO TEXT, NO LETTERS, NO NUMBERS, NO LABELS, NO WATERMARKS, NO BORDERS.

Scene to illustrate:
<SCENE_DESCRIPTION>
```

---

## 2. Tips for Describing Postures Clearly

- **Specify camera angle & body orientation explicitly** so similar bench exercises never look ambiguous:
  - *Chest-Supported Incline Row:* `"Side/three-quarter view of athlete lying FACE-DOWN (prone, chest supported) on a 35-degree slanted incline bench, rowing two dumbbells upward toward the hips with elbows bent back, orange upward arrow and orange highlight on mid-back/rhomboids."`
  - *Incline Dumbbell Curl:* `"Side/three-quarter view of athlete SEATED FACE-UP leaning back against a 50-degree incline bench, upper arms hanging vertically straight down, curling two dumbbells upward at the elbows, curved upward orange arrow and orange highlight on biceps."`
- **Multi-pose mobility flows:** Ask for a side-by-side two-pose flow on one mat connected by a smooth curved two-way orange arrow (e.g., *Cobra / Child's Pose Flow*).
- **Wall / Box PT movements:** Specify architectural geometry in muted steel-gray (`#64748b`), such as `"a clean 90-degree interior room corner made of two perpendicular gray walls"` or `"standing on ONE leg atop a low step box"`.

---

## 3. WebP Compression & Registration

Convert the generated image into a `400×300` WebP thumbnail (`~3–6 KB`) and register it:

```bash
# 1. Convert and resize to 400x300 WebP at quality 80
cwebp -quiet -q 80 -resize 400 300 raw_input.jpg -o src/img/exercises/<exercise-id>.webp
```

Then:
1. Set `"diagram": "img/exercises/<exercise-id>.webp"` on the exercise entry in `src/catalog.json`.
2. Add `'./img/exercises/<exercise-id>.webp'` to `PRECACHE_URLS` in `src/sw.js` so it works 100% offline.
