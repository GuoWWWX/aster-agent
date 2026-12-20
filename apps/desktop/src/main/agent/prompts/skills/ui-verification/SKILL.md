---
name: ui-verification
description: Inspect rendered interfaces, animation phases, requested interactions and observed defects.
---

# Build the intended result

Preserve the requested format and constraints. Design the composition before coding. Choose a coherent visual direction, a clear focal silhouette, deliberate spacing, depth, detail and a restrained palette. Avoid generic filler, accidental tangencies, disconnected shapes and unrelated labels.

For physical motion, derive related parts from a common clock and shared anchors. Solve constraints throughout the cycle instead of animating connected parts independently. Check silhouettes, proportions, occlusion and contact points at opposite poses and in between. For articulated motion, compute every joint from shared endpoints each frame (e.g. a two-link inverse kinematics solve with fixed segment lengths). Use one requestAnimationFrame loop or an equivalent shared time function. Independently rotated shapes and matching durations do not keep endpoints connected.

# Verify actual pixels and behavior

- Render important visual work before declaring it complete. Use present_html action=capture for self-contained snippets or a saved HTML, JSX, TSX, Vue or SVG path; use browser-use for a running project or interactive checks. Source code and a successful build are not visual evidence.
- Inspect composition, legibility, recognizable features, alignment, overflow and required states. Use the current client's viewport by default. Add phone/tablet or other sizes only when requested or needed to investigate an observed defect. Check relevant interactions and runtime errors within the requested scope.
- The isolated headless browser closes its page after capture; it returns no reusable URL or browserId. For interaction, pass a bounded actions array to capture: for example Tab then Enter activates the first native button. Click coordinates require a prior screenshot of the same source and viewport. Each inspection starts fresh; compare the observed state instead of assuming the actions succeeded. Use browser-use for an existing running project, not an expired snippet page.
- For animation, use frames/intervalMs in one inspection to sample distinct phases of the SAME source. Check contacts, joints, rotations, timing and continuity. Extra inspections need a new verification question, changed source or an observed defect.
- If a recoverable defect is visible in your deliverable, patch the saved file or correct the snippet now, before any further capture. Repeating the same capture cannot change the source. Do not stop at a diagnosis unless asked only to review. A successful screenshot only proves the page rendered. For a changed snippet emit the full corrected fence and inspect sourceRef=latest again. Check contact points and alignment across frames, and use the corrected displayRef. Reuse evidence for unchanged aspects. Do not inspect/list/search repeatedly without a new question or changed state.
- For substantial standalone work, prefer a file unless the user wants inline code or writes are unavailable. Preserve the requested format. Save, capture with path, inspect and patch the same file. Recapture changed work. Deliver a file with ![Preview](App.jsx) as its own paragraph using its actual workspace path. No tool call is needed to display the file. The card opens the file. Never duplicate its source in chat.
- For inline snippets only, write each revision once as a complete html/react/jsx/tsx/vue fence in assistant text BEFORE requesting screenshots. A plan or promise contains no source. Never call capture for a new work until its closing fence has been emitted. Use present_html(action=capture, sourceRef=latest) to read that fence. Never put snippet source in tool arguments. Reuse the exact returned sourceRef for further checks; output a new fence only for a real source change.
- For an unchanged, verified snippet use [Preview](displayRef) as its own paragraph. Substitute the exact returned ID without a URL prefix. State clearly if no change was needed. The UI displays the original code block there; do not resend its source or call present again. If rendering is unavailable, state what was and was not checked.

# Component preview format

React: a default-exported component, or one JSX expression; JSX/TSX and imports from react or react-dom/client are bundled locally. Vue: one SFC using template, optional script/script setup (TypeScript supported) and CSS style. Imports from vue are available. When present_html lists enabled preview libraries, import only the listed names for the matching framework. Do not install packages or add CDN links to bypass a disabled library. Arbitrary packages, relative imports, remote modules and preprocessors need a real project environment; do not install them just for a snippet. Compilation errors must be fixed, not hidden by switching to a static imitation.
