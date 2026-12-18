# Projects: where each project lives, and its pages

M-20261216-012, #8195: projects like the reference design, behind the one
personal switch "Projects" (Settings > Appearance > Sidebar, off by default).
Each project says where it lives (the cloud, which computer, which folder)
wherever it is listed or opened. The screens are the chosen mockups of the
round of 2026-12-16: the sidebar's Projects section (D-20261216-053 A), the
Projects page (D-20261216-054 A), New project with the place as a radio list
(D-20261216-055 A), a project's page in two columns (D-20261216-056 A), and a
project's conversation with "Nimbus ›" in its header (D-20261216-057 A). The
grey place line is D-20261216-037 A. All data is made up (Ada, Atlas, Nimbus).

Reproduce (headless, no window opens):

```sh
node scripts/capture/projects-place-and-pages.mjs
```

The gallery is `src/gallery/projects.html` (the real sidebar and pages on a
synthetic store; `?projects=off` is the switch off).

The captures, light and dark, French then English (the first row is the
switch off, the others the switch on):

- Before: the switch off, the sidebar as it is today, unchanged: [light, French](assets/projects-place-and-pages/before-sidebar-off-light-fr.png), [light, English](assets/projects-place-and-pages/before-sidebar-off-light-en.png), [dark, French](assets/projects-place-and-pages/before-sidebar-off-dark-fr.png), [dark, English](assets/projects-place-and-pages/before-sidebar-off-dark-en.png).
- The sidebar's Projects section, each project with its grey place line: [light, French](assets/projects-place-and-pages/sidebar-light-fr.png), [light, English](assets/projects-place-and-pages/sidebar-light-en.png), [dark, French](assets/projects-place-and-pages/sidebar-dark-fr.png), [dark, English](assets/projects-place-and-pages/sidebar-dark-en.png).
- The Projects page: [light, French](assets/projects-place-and-pages/projects-page-light-fr.png), [light, English](assets/projects-place-and-pages/projects-page-light-en.png), [dark, French](assets/projects-place-and-pages/projects-page-dark-fr.png), [dark, English](assets/projects-place-and-pages/projects-page-dark-en.png).
- New project, the place as a radio list: [light, French](assets/projects-place-and-pages/new-project-light-fr.png), [light, English](assets/projects-place-and-pages/new-project-light-en.png), [dark, French](assets/projects-place-and-pages/new-project-dark-fr.png), [dark, English](assets/projects-place-and-pages/new-project-dark-en.png).
- A project's page: start a conversation, its conversations, Place, Instructions and Files: [light, French](assets/projects-place-and-pages/project-page-light-fr.png), [light, English](assets/projects-place-and-pages/project-page-light-en.png), [dark, French](assets/projects-place-and-pages/project-page-dark-fr.png), [dark, English](assets/projects-place-and-pages/project-page-dark-en.png).
- Its instructions opened in place, with their size against the budget: [light, French](assets/projects-place-and-pages/project-instructions-light-fr.png), [light, English](assets/projects-place-and-pages/project-instructions-light-en.png), [dark, French](assets/projects-place-and-pages/project-instructions-dark-fr.png), [dark, English](assets/projects-place-and-pages/project-instructions-dark-en.png).
- A project's conversation: "Nimbus ›" before its title: [light, French](assets/projects-place-and-pages/project-conversation-light-fr.png), [light, English](assets/projects-place-and-pages/project-conversation-light-en.png), [dark, French](assets/projects-place-and-pages/project-conversation-dark-fr.png), [dark, English](assets/projects-place-and-pages/project-conversation-dark-en.png).

Tests: `src/components/projects/projects.dom.test.ts` (the screens, the
switch off, the one-conversation exception), `src/lib/no-visible-ids.test.ts`
(no id on screen), and on the server `server/projects/*.test.ts`,
`server/bot-projects-api.test.ts` and `server/project-isolation.e2e.test.ts`.
