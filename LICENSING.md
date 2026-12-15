# Licensing

Sagax is owned by Pulsatrix Technologies inc. It is source available.
Everything written by Pulsatrix Technologies inc. is under the
[PolyForm Noncommercial License 1.0.0](LICENSE) with the
[Pulsatrix Additional Permission 1.0](ADDITIONAL-PERMISSION.md). Sagax is
free for personal use, small organizations, nonprofits and public bodies,
one person on their own, a test lab and a proof of concept. Other
commercial use comes with a Perspicax plan. The license also has an app
store distribution condition.

Two kinds of code keep another license:

- **Code from the original project.** Sagax builds on an earlier open source
  project under the Apache License 2.0. The code that comes from it stays
  under that license.
- **Third-party components** keep their own licenses.

This page explains, in plain words, which part is under which license. The
license files are the legal text; when this page and a license file
disagree, the license file wins. Attribution notices are in
[NOTICE](NOTICE).

## Which part is under which license

| Part | Where | License |
|---|---|---|
| Pulsatrix code: everything written by Pulsatrix Technologies inc. | everything not listed below | PolyForm Noncommercial 1.0.0 ([LICENSE](LICENSE)) with the Pulsatrix Additional Permission 1.0 ([ADDITIONAL-PERMISSION.md](ADDITIONAL-PERMISSION.md)) |
| Code from the original project | the lines from it in the files listed in [LICENSES/Apache-2.0-SCOPE.md](LICENSES/Apache-2.0-SCOPE.md), in the source repository | Apache License 2.0 ([LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt)) |
| Third-party components | [`third_party/`](third_party/) and [NOTICE](NOTICE) | each component's own license |

The root [LICENSE](LICENSE) and
[ADDITIONAL-PERMISSION.md](ADDITIONAL-PERMISSION.md) apply to everything
Pulsatrix Technologies inc. wrote in the repository (rows 2 and 3 keep
their own licenses), except `business/` and `ios/`, which carry their own
copies of the same two texts.

In a file that carries lines from the original project, those lines keep
the Apache License 2.0 and its notices, and the lines written by Pulsatrix
Technologies inc. are under the Pulsatrix license. Apache License 2.0,
section 4, lets Pulsatrix license its own modifications and the work as a
whole under other terms while the original code keeps its license.

A copy already published under another license keeps that license.

## Free cases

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

A small managed service provider under the threshold may use Sagax as an
internal tool to serve its clients, as long as no client gets a copy of the
software, an account in it or access to its features.

## What needs an agreement

- **App store or public software marketplace distribution** of Sagax or a
  derivative of it requires prior written permission from
  Pulsatrix Technologies inc. This condition does not limit the
  Apache-licensed parts listed above.
- **Other commercial use** needs a commercial license. A Perspicax plan
  includes it for the subscribed organization.
- **Resale is never free**: selling or renting the software, offering it to
  customers as a hosted, managed or white-label service, or including it in
  a paid service (a managed services contract included) needs a written
  partner agreement with Pulsatrix Technologies inc.

There is no license key: nothing in the apps checks or blocks a use. The
license applies by its text. Sagax is "source available", not "open
source".

## Code from the original project: Apache License 2.0

- **Any use of that code is allowed, commercial use included**, under the
  terms of the Apache License 2.0. This covers the code that comes from the
  original project, not Sagax as a whole.
- **Keep the notices.** A copy you distribute, changed or not, carries the
  license ([LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt)) and the
  attribution notices ([NOTICE](NOTICE)), and the files you changed say so
  (section 4 of the license).

## Official builds

There is one official build of each app. The desktop app, the server image
and the npm package are built from this repository, `business/` included;
the iPhone and iPad app is built from `ios/`. Each official build must ship
the license, the additional permission, the Apache License 2.0 text, this
map, [NOTICE](NOTICE) and [TRADEMARKS.md](TRADEMARKS.md).

## Perspicax is a separate product

Perspicax, which provides Sagax Business (the organization layer and its
admin console), is a separate, proprietary commercial product of Pulsatrix
Technologies inc. It is not part of this repository and the licenses of
this repository do not cover it.

## Where the code comes from

Sagax is based on an earlier open source project under the Apache License
2.0. That project's name, its copyright and attribution notices, the
history of its license, its trademark notice and a summary of the changes
made by Pulsatrix Technologies inc. are kept in [NOTICE](NOTICE). Its code
stays under the Apache License 2.0 wherever it is in this repository:
`business/` holds none of it, and the files that still carry lines from it
are listed in [LICENSES/Apache-2.0-SCOPE.md](LICENSES/Apache-2.0-SCOPE.md)
in the source repository. Apache 2.0 section 6 does not grant trademark
rights.

The `enterprise/` directory of the original project is not part of this
tree. Its source and its license check were never copied here; with the
directory absent, the server reports `{"edition":"oss"}`.

## Contributions

Contributions are accepted under the contributor agreement described in
[CLA.md](CLA.md), which lets Pulsatrix Technologies inc. distribute them
under the repository's license. Contributions from outside Pulsatrix
Technologies inc. need the signed agreement before they are merged.

## Third-party components

Bundled third-party software keeps its own licenses. Notices, license
texts, source locations, and the SBOM are listed in [NOTICE](NOTICE) and
[`third_party/`](third_party/).

## Trademarks

See [TRADEMARKS.md](TRADEMARKS.md) for the Sagax and Pulsatrix marks and
fair descriptive use. No license of this repository grants the use of the
Perspicax name or logo.
