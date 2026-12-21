# Licensing

Sagax is owned by Pulsatrix Technologies inc. It is source available: the
code is public, you may read it, run it, change it, share it and contribute
to it. Everything written by Pulsatrix Technologies inc. is under the
[Sagax Public License 1.0](LICENSE), a license that stands on its own. Its
one large limit: no commercial use without a customer or reseller agreement
with Pulsatrix.

Two kinds of code keep another license:

- **Code from the original project.** Sagax builds on an earlier project
  published under the Apache License 2.0. The code that comes from it stays
  under that license.
- **Third-party components** keep their own licenses.

This page explains, in plain words, who can use Sagax for free, who needs an
agreement, and which part is under which license. The license files are the
legal text; when this page and a license file disagree, the license file
wins. Attribution notices are in [NOTICE](NOTICE).

SPDX identifier of the license: `LicenseRef-Sagax-Public-1.0`.

## Who can use Sagax for free

- **You, for personal use**, outside a business and outside paid work.
- **A nonprofit, a school or a public body**, for its own use only. It needs
  an agreement as soon as it offers Sagax to others for payment or acts for
  a business.
- **Any organization, for one trial of 90 days.** One trial for the
  organization and all its affiliates together, 90 calendar days in a row,
  for internal evaluation, out of production and without serving a customer.
  A new account, team, installation, version or affiliate does not restart
  it.
- **Any organization, to test internally**, with no time limit, only to
  evaluate or develop contributions to Sagax. This never extends or replaces
  the trial: evaluating Sagax for your own use is trial use and ends with
  the trial.
- **Any organization, to contribute**: running Sagax to develop, test and
  submit contributions is free, paid staff and automated tests included.

The trial, the internal tests and the contribution work never cover routine
work, production or work for a customer.

## Who needs an agreement

Commercial use needs a signed agreement with Pulsatrix before it starts.
Commercial use is either of these:

- any use by or for a for-profit organization, even internal and even
  without revenue, and any work by or for a person in a business, a
  profession or a paid engagement;
- selling, hosting, offering or using the code or its functions for a
  commercial benefit, including installation, integration, support, managed
  services and bundles with no separate price.

There is no general exemption for small businesses, small service providers
or people working alone.

There are two agreements:

- **Customer.** You use Sagax to produce your own work. You may charge your
  clients for that work, a finished report for example, as long as they get
  no copy of Sagax, no account, no access and no bot in their name.
- **Reseller.** One of your clients gets a copy, an account, an access or a
  bot in its name, or you run Sagax on someone else's behalf. Each of your
  end customers accepts the
  [Reseller End Customer Annex](docs/legal/reseller-end-customer-annex.md)
  before use, and you report each end customer to Pulsatrix. The end
  customer gets its rights from you through that annex and needs no direct
  agreement with Pulsatrix.

An organization can hold both. The
[risk and privacy terms](docs/legal/risk-and-privacy.md) describe the
schedules that go into these agreements.

**Distribution through an app store or an installable catalog** needs prior
written permission from Pulsatrix. Nothing else does: publishing a modified
copy of the code (a public fork, a source mirror) stays permitted for the
uses the license permits.

## How to get an agreement

Write to Pulsatrix Technologies inc. through <https://pulsatrix.ca>. Say who
will use Sagax, for what, and whether your clients will get a copy, an
account, an access or a bot. Fees are set in the agreement. Contributions
can reduce them, down to zero: see the
[Contributor Program](docs/legal/contributor-program.md).

A customer or reseller agreement gives the right of commercial use within
its scope, whatever the offer it comes with, a managed service included.
An agreement you already signed with Pulsatrix continues on its own terms.

## Earlier versions

A version already published under another license keeps that license and its
permissions. The Sagax Public License 1.0 does not replace or extend the
former Pulsatrix Additional Permission, and earlier permissions do not cover
new code automatically.

## Which part is under which license

| Part | Where | License |
|---|---|---|
| Pulsatrix code: everything written by Pulsatrix Technologies inc., and the contributions it may license | everything not listed below | Sagax Public License 1.0 ([LICENSE](LICENSE)) |
| Code from the original project | the lines from it in the files listed in [LICENSES/Apache-2.0-SCOPE.md](LICENSES/Apache-2.0-SCOPE.md), in the source repository | Apache License 2.0 ([LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt)) |
| Third-party components | [`third_party/`](third_party/) and [NOTICE](NOTICE) | each component's own license |

The root [LICENSE](LICENSE) applies to everything Pulsatrix Technologies inc.
wrote in the repository (rows 2 and 3 keep their own licenses). `business/`
and `ios/` carry their own copies of the same text.

In a file that carries lines from the original project, those lines keep
the Apache License 2.0 and its notices, and the lines written by Pulsatrix
Technologies inc. are under the Sagax Public License 1.0. The Sagax Public
License places no conditions on the Apache-licensed lines.

## Code from the original project: Apache License 2.0

- **Any use of that code is allowed, commercial use included**, under the
  terms of the Apache License 2.0. This covers the code that comes from the
  original project, not Sagax as a whole.
- **Keep the notices.** A copy you distribute, changed or not, carries the
  license ([LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt)) and the
  attribution notices ([NOTICE](NOTICE)), and the files you changed say so
  (section 4 of the license).

## Risk, privacy and the software before version 1.0

The license provides the code as is, to the fullest extent the law permits
and never further. It says itself what it cannot exclude: liability for
bodily or moral injury, liability for material injury caused by an
intentional or gross fault, the protections of consumer law, and any other
right the law makes mandatory. Every release below version 1.0 is unstable.
You choose your model providers and tools and you answer for them. The full
text is in section 9 of the [LICENSE](LICENSE) and in the
[risk and privacy terms](docs/legal/risk-and-privacy.md).

## Official builds

There is one official build of each app. The desktop app, the server image
and the npm package are built from this repository, `business/` included;
the iPhone and iPad app is built from `ios/`. Each official build must ship
the license, the Apache License 2.0 text, this map, [NOTICE](NOTICE) and
[TRADEMARKS.md](TRADEMARKS.md).

## Perspicax is a separate product

Perspicax, which provides Sagax Business (the organization layer and its
admin console), is a separate, proprietary commercial product of Pulsatrix
Technologies inc. It is not part of this repository and the licenses of
this repository do not cover it.

## Where the code comes from

Sagax is based on an earlier project published under the Apache License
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

Contributions are welcome, and contributing is free. They are accepted under
the [Sagax Contributor Agreement](CLA.md), which lets Pulsatrix Technologies
inc. distribute them under the repository's license and under commercial
terms. Contributions from outside Pulsatrix Technologies inc. need the
signed agreement before they are merged. See
[CONTRIBUTING.md](CONTRIBUTING.md) and the
[Contributor Program](docs/legal/contributor-program.md).

## Third-party components

Bundled third-party software keeps its own licenses. Notices, license
texts, source locations, and the SBOM are listed in [NOTICE](NOTICE) and
[`third_party/`](third_party/).

## Trademarks

See [TRADEMARKS.md](TRADEMARKS.md) for the Sagax and Pulsatrix marks and
fair descriptive use. No license of this repository grants the use of the
Perspicax name or logo.
