# Ninja Forms tracking for Google Ads enhanced conversions

Author: Nathan O'Connor
Version: 1.2

Listens for Ninja Forms submissions, normalises and SHA-256 hashes the user-provided data fields
Google Ads wants, and pushes one `nj_form_submit` event to the dataLayer. Personal data is only ever
read once your CMP has granted `ad_user_data`, re-checked on every submission.

**Install is one GTM Custom HTML tag.** Paste the file in, set one country code, trigger on All
Pages. Nothing to toggle.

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
3. Set `DEFAULT_COUNTRY` to the country most of this site's visitors are in.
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

Consent is checked **per submission, before any field is read**, and **fails closed**: no signal,
an unreadable shape, a reset dataLayer, a `default` after an `update`, or a region-scoped entry
for somewhere else all resolve to denied.

If you are not running Consent Mode v2, no user data is collected, and the script logs one console
warning saying so, because silence there is indistinguishable from working. Set
`REQUIRE_EXPLICIT_CONSENT = false` only if you have another lawful basis and know what it is.
`window.formTrackingConsentFn` overrides the check and must return exactly `true` to grant.

## GTM setup

Same shape as the HTML forms version — both emit the same `user_data` object — but a **different
event name**, so this needs its own trigger. The variables can be shared; the trigger cannot.

1. Data Layer Variables: `user_data`, `form_details.form_id`, `form_details.form_name`. Set Data
   Layer Version 2 so nested objects resolve.
2. Variables → New → **User-Provided Data**, type **Code**, pointed at `{{DLV - user_data}}`.
3. Google Ads Conversion Tracking tag, trigger Custom Event = `nj_form_submit`, with the
   User-Provided Data variable attached and `ad_storage` in its Consent Settings.

   If a site runs both HTML and Ninja forms, either add a second trigger (`html_form_submit`) to
   the same Ads tag, or build one tag per form type. One tag on two triggers is simpler.

Put a condition on that trigger naming the forms that are genuinely leads, or every Ninja form on
the site counts as a conversion.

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
- `form-tracking.js`: the 1.0 script, kept for reference. Do not install it.

Questions: [info@nathanoconnor.co.uk](mailto:info@nathanoconnor.co.uk)
