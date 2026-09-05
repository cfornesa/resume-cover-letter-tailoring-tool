# Responsive workflow checklist

This checklist covers the supported responsive behavior for the Resume & Cover
Letter Tailoring Tool. Run it with the frontend workflow serving the preview,
and repeat the checks at each viewport below.

## Representative viewports

| Profile | Width × height | Expected layout |
| --- | --- | --- |
| Phone | 390 × 844 | Single-column content, mobile navigation button, stacked actions |
| Narrow phone | 320 × 740 | Same as phone; no horizontal page scrolling |
| Tablet | 768 × 1024 | Single-column workspace, mobile navigation button, wrapped action groups |
| Desktop | 1440 × 1000 | Persistent sidebar, two-column workspace, full action groups |

## Pass criteria

- [ ] The page has no horizontal scrollbar at any representative viewport.
- [ ] Intake cards keep profile/resume and job-description inputs, import, save,
  parse, cancel, and reset controls reachable.
- [ ] Parsed insights fields and the save-corrections control remain inside the
  card when keyword lists are long.
- [ ] Generated resume and cover-letter textareas, save/reset actions, export
  buttons, ATS analysis, gap lists, and feedback remain reachable. Long
  keywords and provider errors wrap rather than widening the page.
- [ ] ATS reports stack their critical and advisory groups on narrow screens.
- [ ] History rows wrap long metadata and keep restore/delete actions visible.
  Empty history and empty library states remain readable.
- [ ] Settings fields and reset/save actions stack on phone-sized screens.
- [ ] Export override dialogs and library create/edit/delete dialogs fit inside
  the viewport, scroll internally when content is tall, and keep both actions
  reachable.
- [ ] The mobile menu opens from workspace, library, and settings, traps Tab
  focus inside the menu, closes with Escape or its close button, and returns
  focus to the opener.
- [ ] On desktop, the sidebar remains available while the long workspace is
  scrolled.

## Audit record

The implementation pass was checked against the representative phone, tablet,
desktop, library, and settings previews. The API-backed generated/ATS states
should be repeated with a configured provider and populated local records; the
same wrapping and internal-scroll rules apply to their long-text and error
states.
