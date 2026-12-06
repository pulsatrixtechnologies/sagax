# Licensing

Sagax is owned by Pulsatrix Technologies inc. It has two parts with two
licenses:

- **The core** is open source under the [Apache License 2.0](LICENSE). It is
  most of this repository: the desktop app, the server, the bots, the
  engines, routines, memory, voice, the web app and the Android app.
- **The business features and the Apple apps** are source available under
  the [PolyForm Noncommercial License 1.0.0](business/LICENSE) with the
  [Pulsatrix Additional Permission 1.0](business/ADDITIONAL-PERMISSION.md).
  They are free for personal use, small organizations, nonprofits and public
  bodies, one person on their own, a test lab and a proof of concept. Other
  commercial use comes with a Perspicax plan. The license also has an app
  store distribution condition.

This page explains, in plain words, which part is under which license. The
license files are the legal text; when this page and a license file
disagree, the license file wins. Attribution notices are in
[NOTICE](NOTICE).

## Which part is under which license

The closest enclosing `LICENSE` file governs each directory. The root
[LICENSE](LICENSE) covers the core and other paths without a more specific
license. The original-project code and third-party components keep the
licenses shown below. The additional permission applies only to material
under the PolyForm license in `business/` and `ios/`. The Apache-licensed
`ios/Widgets/` and `ios/ShareExtension/` directories each have their own
`LICENSE` file and fall outside that permission.

| Part | Where | License |
|---|---|---|
| The core | everything not listed below | Apache License 2.0 ([LICENSE](LICENSE)) |
| Business features (tools for managed service providers and organizations) | [`business/`](business/) | PolyForm Noncommercial 1.0.0 ([business/LICENSE](business/LICENSE)) with the Pulsatrix Additional Permission 1.0 ([business/ADDITIONAL-PERMISSION.md](business/ADDITIONAL-PERMISSION.md)) |
| Apple apps: iPhone and iPad, Apple Watch, CarPlay and Siri, the notification extension | [`ios/`](ios/), with the Apache exceptions below | PolyForm Noncommercial 1.0.0 ([ios/LICENSE](ios/LICENSE)) with the Pulsatrix Additional Permission 1.0 ([ios/ADDITIONAL-PERMISSION.md](ios/ADDITIONAL-PERMISSION.md)) |
| iOS widgets and the share extension | [`ios/Widgets/`](ios/Widgets/), [`ios/ShareExtension/`](ios/ShareExtension/) | Apache License 2.0 ([Widgets license](ios/Widgets/LICENSE), [Share Extension license](ios/ShareExtension/LICENSE)) |
| Parts of `ios/` files that come from the original project | the files listed in [ios/LICENSE-SCOPE.md](ios/LICENSE-SCOPE.md) | Apache License 2.0 for those parts |
| Android app | [`android/`](android/) | Apache License 2.0 |
| Third-party code | [`third_party/`](third_party/) and [NOTICE](NOTICE) | each component's own license |

## The core: Apache License 2.0

- **Any use is allowed, commercial use included.** You may use the core for
  yourself or in and for a business, host it as a service, change it, and
  share, bundle or sell it, under the terms of the Apache License 2.0.
- **Keep the notices.** A copy you distribute, changed or not, carries the
  license ([LICENSE](LICENSE)) and the attribution notices
  ([NOTICE](NOTICE)), and the files you changed say so (section 4 of the
  license).
- **A core-only build uses Apache License 2.0 for all Sagax code.** This build
  excludes `business/` and the parts of `ios/` under PolyForm Noncommercial.
  The core never imports `business/`: a guard test checks it before
  every merge, and a CI job deletes the folder and builds the core.

## Business features and the Apple apps: free cases

The PolyForm Noncommercial License and the additional permission make these
uses free:

- **Personal and other noncommercial use.**
- **Nonprofits, schools, health and public safety organizations, research
  and environmental organizations, and governments**, whatever their size.
- **Small organizations**: under 100,000 US dollars of gross revenue in the
  last complete fiscal year and fewer than 10 people (employees, officers
  and contractors), counting every organization under common control.
- **One person for their own work**, even inside a larger organization, as
  long as the organization has not adopted the software.
- **An internal test lab**, with no time limit, while it stays out of
  production and serves no client.
- **A proof of concept with your real data**, for 90 days.

A small managed service provider under the threshold may use the business
features as an internal tool to serve its clients, as long as no client gets
a copy of the software, an account in it or access to its features.

## Business features and the Apple apps: what needs an agreement

- **App store or public software marketplace distribution** of these parts
  or a derivative of them requires prior written permission from
  Pulsatrix Technologies inc. This condition does not limit the
  Apache-licensed parts listed above.
- **Other commercial use** needs a commercial license. A Perspicax plan
  includes it for the subscribed organization.
- **Resale is never free**: selling or renting the software, offering it to
  customers as a hosted, managed or white-label service, or including it in
  a paid service (a managed services contract included) needs a written
  partner agreement with Pulsatrix Technologies inc.

There is no license key: nothing in the apps checks or blocks a use. The
license applies by its text. These parts are "source available", not "open
source".

## Since when

- Every release up to and including Sagax 0.8.187, and every commit
  published before the `business/` and `ios/` license files, is entirely
  under the Apache License 2.0 and stays so: the Apache License grants are
  perpetual and irrevocable.
- The split in the table applies from the first release after 0.8.187.
  Earlier copies keep the Apache License 2.0 they were published under.
- The app store distribution condition applies starting with the release
  after 0.8.188.
- Sagax releases 0.4.0 to 0.8.27 were first published with the PolyForm
  Noncommercial License 1.0.0 on the changes made by Pulsatrix Technologies
  inc. Pulsatrix Technologies inc. also makes those releases available under
  the Apache License 2.0.

## Official builds

There is one official build of each app. The desktop app, the server image
and the npm package are built from the core and `business/`; the iPhone and
iPad app is built from `ios/`. Each part keeps its own license. Each
official build under the split must ship both license texts, the additional
permission, this map, [NOTICE](NOTICE) and [TRADEMARKS.md](TRADEMARKS.md).

## Perspicax is a separate product

Perspicax, which provides Sagax Business (the organization layer and its
admin console), is a separate, proprietary commercial product of Pulsatrix
Technologies inc. It is not part of this repository and neither license
covers it.

## Where the code comes from

Sagax is based on an earlier open source project under the Apache License
2.0. That project's name, its copyright and attribution notices, the
history of its license, its trademark notice and a summary of the changes
made by Pulsatrix Technologies inc. are kept in [NOTICE](NOTICE). Its code
stays under the Apache License 2.0 wherever it is in this repository:
`business/` holds none of it, and the parts of `ios/` that still come from
it are listed in [ios/LICENSE-SCOPE.md](ios/LICENSE-SCOPE.md). Apache 2.0
section 6 does not grant trademark rights.

The `enterprise/` directory of the original project is not part of this
tree. Its source and its license check were never copied here; with the
directory absent, the server reports `{"edition":"oss"}`.

## Contributions

Contributions to the core are accepted under the Apache License 2.0
(section 5 of the license). Contributions to `business/` and `ios/` are
accepted under the contributor agreement described in [CLA.md](CLA.md),
which lets Pulsatrix Technologies inc. distribute them under that
directory's license. Contributions from outside Pulsatrix Technologies inc.
need the signed agreement before they are merged.

## Third-party components

Bundled third-party software keeps its own licenses. Notices, license
texts, source locations, and the SBOM are listed in [NOTICE](NOTICE) and
[`third_party/`](third_party/).

## Trademarks

See [TRADEMARKS.md](TRADEMARKS.md) for the Sagax and Pulsatrix marks and
fair descriptive use. Neither license grants the use of the Perspicax name
or logo.
