# Ninja Forms tracking for Google Ads enhanced conversions

Author: Nathan O'Connor
Version: 1.3

Listens for Ninja Forms submissions, normalises and SHA-256 hashes the user-provided data fields
Google Ads wants, and pushes one `nj_form_submit` event to the dataLayer. Personal data is only ever
read once your CMP has granted `ad_user_data`, re-checked on every submission.

**Install is one GTM Custom HTML tag.** Paste the file in, set three constants — a country code,
`CONSENT_MODE`, and whether to assume that country on addresses — and trigger on All Pages.

This feeds **Google Ads enhanced conversions only**. Do not put the hashed fields into GA4 event
parameters or custom dimensions.

## If you are upgrading from 1.0

1.2 is a rewrite. The event is now `nj_form_submit`, not `form_submission_hashed`, and the GTM setup
is different. Read this before deciding to keep the old one.

**It matched on the field label.** Labels are free text that whoever administers the form can
change at any time. Rename "Email Address" to "Your email" and tracking stops, with no error and
no signal — you just get a match rate that quietly drops. 1.2 matches on the field **type**, which
is structural and cannot be edited from the form builder.

**It pushed every unrecognised field in plain text.** On the form this was rebuilt against, that
included a "Reason for enquiry" dropdown whose value was `Sickness absence`. Article 9 health
data, into a global array every tag and third-party script on the page can read. The free-text
message box went the same way.

**It never converted phone numbers to E.164.** It stripped brackets, spaces and hyphens, which is
closer than the HTML version managed but still not what Google requires. `07700 900123` has to
become `+447700900123` or it can never match, and Google reports no error when it doesn't.

**It threw on any validation failure.** `responseData.response.data.fields` was dereferenced
unguarded, so a response carrying errors instead of fields raised a TypeError.

**There was no consent gate at all.**

## What it collects

An allowlist. Only these fields ever leave the page; everything else is discarded.

| Field | Ninja type | Sent as | Hashed |
|---|---|---|---|
| Email | `email` | `sha256_email_address` | yes |
| Phone | `phone` | `sha256_phone_number` | yes |
| First name | `firstname` | `address.sha256_first_name` | yes |
| Last name | `lastname` | `address.sha256_last_name` | yes |
| Street | `address` | `address.sha256_street` | yes |
| City | `city` | `address.city` | no |
| Region | `liststate` | `address.region` | no |
| Postcode | `zip` | `address.postal_code` | no |
| Country | `listcountry` | `address.country` | no |

Google needs at least an email, a phone number, or a complete address (first name, last name,
postal code and country). Without one of those the `user_data` object is dropped and you get a
bare `nj_form_submit`.

### How fields are matched

**Type first.** A Ninja field of type `email` is an email whatever it is labelled, and the type
cannot be changed from the form editor the way a label can.

**Admin key second**, for the types that carry no meaning on their own. A "Contact Name" field is
just a `textbox`, so its key `contact_name_1591628809250` is what identifies it. Ninja appends a
creation timestamp to most keys; that gets stripped before matching. `contact_name` then resolves
to a full name and is split into first and last.

**Label never.**

`company_name` matches nothing and is dropped. It is a company, not a person, and hashing it as
one poisons your match data with something that was never a human being.

Never read, whatever they contain: `submit`, `button`, `html`, `hr`, `recaptcha`, `spam`,
`honeypot`, `hidden`, `password`, and every credit-card, product and total type.

## Install

1. **Tags → New → Tag Configuration → Custom HTML.**
2. Open the `ninja-forms` file in this repo, select **all of it**, and paste it into the HTML box.
   Include the `<script>` and `</script>` lines.
3. Set the three constants in the config block near the top. Each is a question about the site,
   not a preference:

   ```js
   var DEFAULT_COUNTRY        = 'GB';    // where are most of this site's visitors?
   var CONSENT_MODE           = 'cmp';   // does this site have a cookie banner?
   var ASSUME_DEFAULT_COUNTRY = false;   // do enquiries come from one country?
   ```

   `DEFAULT_COUNTRY` turns national phone formats into E.164 and is the one that quietly ruins
   everything if it is wrong — see below.

   `CONSENT_MODE` is `'cmp'` if the site has a consent banner and `'none'` if it does not. It
   decides whether anything is collected at all when no consent signal is present, so read the
   Consent section before setting `'none'` — it is a statement about the deployment and the script
   trusts you.

   `ASSUME_DEFAULT_COUNTRY` is the one most sites need and nobody expects. Google discards an
   address unless it has first name, last name, postcode **and** country together — and almost no
   lead form asks for country. Set it to `true` and country is filled from `DEFAULT_COUNTRY`;
   leave it `false` and most forms will send no address at all. Set it only where enquiries
   genuinely come from one country — it is an inferred value, not one the visitor gave, and a
   visitor who *does* answer keeps their answer even if we cannot read it.
4. **Triggering → All Pages.**
5. Save.

`SKIP_FORM_IDS` takes Ninja form IDs to ignore entirely, as strings: `['3', '7']`.

### Why DEFAULT_COUNTRY matters

It turns national phone formats into E.164. Get it wrong and every hashed phone number fails to
match, with no error reported anywhere. Numbers already written internationally (`+44…`, `0044…`)
pass through untouched.

## Consent

Google Ads already refuses to transmit user-provided data when `ad_user_data` is denied. This gate
is not about that. It keeps hashed personal data out of `window.dataLayer`, which every other tag
in the container and every third-party script on the page can read regardless of what Google Ads
decides.

Consent is checked **at submit, before a single field is read**. An unreadable shape, a reset
dataLayer or a `default` after an `update` all resolve to denied.

**No signal at all is the case you have to decide**, because "this site has no CMP" and "this site
has a CMP that never emits Consent Mode" are the same silence and nothing in JavaScript separates
them. Declare it with `CONSENT_MODE`:

| `CONSENT_MODE` | Means | What silence does |
|---|---|---|
| `'cmp'` *(default)* | This site has a CMP | Collect nothing — the CMP is misconfigured |
| `'none'` | No CMP here, and you have a lawful basis | Collect |

A signal always wins where there is one, so `'none'` still honours a denial. The script also
fingerprints the common CMPs and reports what it finds as `cmp_detected` whenever there was no
signal to read — never to decide anything, only to name which thing is silent, or to catch a
`'none'` declared on a site that visibly has a banner.

**Region-scoped defaults cannot be resolved here.** The standard Consent Mode setup is a
restrictive default for a list of regions plus a permissive global fallback, and which one applies
depends on where the visitor is — which a browser is not told. Those report `region_unresolved`
rather than guessing. Anyone who answers the banner is unaffected, because their choice is pushed
as a global `update` which resolves it; expect it to affect the
[21.7%–27.4%](https://www.didomi.io/blog/benchmark-average-consent-rate-europe) who never answer.

`window.formTrackingConsentFn` overrides all of it and must return exactly `true` to grant.

## Knowing whether it worked: `user_data_status`

Every push carries one. Without it, five different outcomes pushed an identical event and a broken
install was indistinguishable from a working one.

| Value | Meaning |
|---|---|
| `collected` | `user_data` attached, after a positive signal |
| `collected_undeclared` | Attached because `CONSENT_MODE = 'none'` |
| `consent_denied` | A signal said no |
| `no_consent_signal` | `CONSENT_MODE = 'cmp'` and nothing emitted a signal |
| `region_unresolved` | Consent is set per region, which a browser cannot resolve |
| `no_fields` | Nothing on the form to match on |
| `no_crypto` | No SubtleCrypto, so not a secure context |
| `error` | Hashing or assembly threw |

Ninja delivers the whole field payload with its submit event, so the status is decided and
reported in one place.

The conversion is never what gets gated: the event fires on every successful submission in every
row above. Only the payload is withheld.

## The address block is all four fields or none

`address` is sent only when first name, last name, postal code **and** country are all present.
That is Google's rule: send three of the four and it discards the lot and reports *"your enhanced
conversions addresses are missing required fields"*. A partial address is zero credit and a
warning, so it is withheld entirely.

Email and phone are separate identifiers and go regardless — no lead is lost by this.

Ninja's Address, Zip and Country field types map cleanly, but a form built from plain Textbox
fields usually stops at a name and a postcode. If enquiries come from one country, set
`ASSUME_DEFAULT_COUNTRY = true` and it is filled from `DEFAULT_COUNTRY`.

## GTM setup

Seven steps, in this order. Step 1 first, because until it is done Google discards everything the
rest of this sends and tells you nothing.

**Already set this up for the HTML forms script?** Steps 1, 2, 3 and 5 are shared — the same
variables and the same Google Ads tag serve both. You only need step 4: a second trigger on
`nj_form_submit`, added to the conversion tag you already have.

Names in backticks are what to type. Keep them exactly as written and the later steps will
reference variables that already exist.

---

### Step 1 — Turn on enhanced conversions in Google Ads

Not in GTM. In Google Ads itself.

1. **Goals → Conversions → Summary**, and click the conversion action you want to enhance.
2. **Settings → Enhanced conversions.**
3. Tick **Turn on enhanced conversions** and accept the terms.
4. For the setup method choose **Google Tag Manager**.

If you skip this, everything below will look correct in Preview and Google will silently throw
the data away.

---

### Step 2 — Three Data Layer Variables

**Variables → User-Defined Variables → New → Data Layer Variable.** Create all three.

| Name it | Data Layer Variable Name |
|---|---|
| `DLV - user_data` | `user_data` |
| `DLV - form_id` | `form_details.form_id` |
| `DLV - form_name` | `form_details.form_name` |

In each one, open **Additional Settings** and set **Data Layer Version** to **Version 2**. The
values are nested objects and Version 1 will not reach into them.

---

### Step 3 — The User-Provided Data variable

**Variables → New → Variable Configuration → User-Provided Data.**

1. Under **Type**, choose **Code**, not Manual configuration.
2. In **Variable**, select `{{DLV - user_data}}`.
3. Name it `UPD - form user data`.

If the picker refuses a Data Layer Variable, create a **Custom JavaScript** variable named
`CJS - user data` containing the below, and point the User-Provided Data variable at that instead:

```js
function () {
  return {{DLV - user_data}};
}
```

Code mode takes the whole object in one go, which is why this is one variable rather than the ten
the old setup needed. The script already emits exactly the shape Google expects:

```js
{
  "sha256_email_address": "...",
  "sha256_phone_number": "...",
  "address": {
    "sha256_first_name": "...",
    "sha256_last_name": "...",
    "sha256_street": "...",
    "city": "southampton",
    "region": "hampshire",
    "postal_code": "so99 9xx",
    "country": "GB"
  }
}
```

---

### Step 4 — The trigger

**Triggers → New → Trigger Configuration → Custom Event.**

1. **Event name:** `nj_form_submit`
2. Choose **Some Custom Events**.
3. Set the condition to `{{DLV - form_id}}` **equals** your enquiry form's id — or
   `{{DLV - form_name}}` **contains** something like `contact`.
4. Name it `CE - nj_form_submit (leads)`.

**Do not use "All Custom Events" here.** The script listens to every Ninja form on the site, so a bare Custom Event trigger counts all of them. Site search, logins, newsletter signups and
filter forms would all be counted as conversions. If you genuinely want every form, use All
Custom Events knowingly rather than by default.

Not sure what your form's id or name is? Do step 6 first with a temporary All Custom Events
trigger, read the values off the event, then come back and add the condition.

---

### Step 5 — The Google Ads conversion tag

**Tags → New → Tag Configuration → Google Ads Conversion Tracking.**

1. **Conversion ID** and **Conversion Label** — from the conversion action in step 1.
2. Tick **Include user-provided data from your website**, and select `UPD - form user data`.
3. **Advanced Settings → Consent Settings → Require additional consent for tag to fire**, and add
   `ad_storage`.
4. **Triggering:** the trigger from step 4.
5. Name it `Google Ads - Lead conversion` and save.

The `ad_storage` requirement is not optional. The script's consent gate governs reading personal
data out of a form; it has no say over this tag, which writes `_gcl` cookies and needs consent in
its own right under PECR.

One tag covers both consent states. When consent was denied, `{{DLV - user_data}}` is simply
undefined and the conversion fires without enhanced data, which is what you want.

---

### Step 6 — Preview and check

**Preview**, load the site, submit a test form.

In the Tag Assistant window:

1. Find `nj_form_submit` in the event list on the left. Not there? The script is not running, or
   something on the page is breaking before it. See "If no event fires at all" below — on Ninja this usually means something else on the page is throwing, not that the tag is wrong.
2. Click the event, then the **Variables** tab. `{{DLV - user_data}}` should hold an object with
   `sha256_email_address` and an `address` block.
3. Check the **Tags** tab shows `Google Ads - Lead conversion` fired.

**If the event fires but `user_data` is empty**, consent is being read as denied. Open the browser
console — the script logs one warning explaining exactly that. It fails closed, so no readable
`ad_user_data` signal means no user data, deliberately.

---

### Step 7 — Publish, then confirm properly

Submit the container.

GTM Preview proves the event fires and the tag runs. It does **not** prove Google accepted or
matched the data. For that, go back to **Goals → Conversions**, click the conversion action, and
look at the **Enhanced conversions diagnostics** panel. It takes a day or two to populate and it
is the only honest confirmation that any of this worked.

## If no event fires at all

Ninja dispatches `nfFormSubmitResponse` from a Backbone Radio channel, so **any subscriber that
throws takes the whole chain down with it** and the event is never dispatched.

This is not hypothetical. On a live site, a leftover `ga('send','event',…)` call from a Universal
Analytics setup sat inline in the page. UA has been switched off for years, so `ga` was undefined,
the call threw, and every Ninja submission failed silently — including the tracking script itself,
which had been installed and dead for as long as that snippet had been there.

To check, open the console on the form page and submit:

```js
jQuery(document).on('nfFormSubmitResponse', function (e, d) {
  console.log('fired', d);
});
```

Nothing logged plus a `ReferenceError` in the console means something else in the chain is
throwing. Fix that first. No tracking script can work around it.

## Testing

`test/ninja-forms.test.mjs` drives the script in real Chromium using the exact payload shape a
live Ninja 3 form produces, captured from a real submission — field types, timestamped admin keys
and all.

```bash
npm install playwright
node test/ninja-forms.test.mjs
```

34 assertions. Among them: that "Sickness absence" never leaves the page, that renaming a field's
label does not break matching, and that a validation-failure response does not throw.

## Requirements and limits

- Ninja Forms 3.x, which fires `nfFormSubmitResponse`. Needs jQuery, which Ninja loads itself.
- HTTPS. `crypto.subtle` only exists in a secure context, so on plain HTTP the tag still reports
  submissions but never attaches `user_data`.
- Ninja submits over AJAX, so there is no navigation to hold and tags have time to fire. If your
  form redirects on success, tags race that redirect.
- Never put `{{ ... }}` in the script. GTM substitutes that syntax anywhere in a Custom HTML tag,
  including inside JavaScript comments, and rejects the tag. The test suite fails on any
  occurrence.

## Files

- `ninja-forms`: the script, paste into a GTM Custom HTML tag
- `test/ninja-forms.test.mjs`: the test suite
The 1.0 script has been deleted. It is in git history if you need to compare, but it pushed
every unrecognised field in plain text, so it should not be sitting next to the current one where
someone could install it by mistake.

Questions: [info@nathanoconnor.co.uk](mailto:info@nathanoconnor.co.uk)
