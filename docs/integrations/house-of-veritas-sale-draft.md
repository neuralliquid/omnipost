# House of Veritas sale draft handoff (v1)

This is a source-only/manual integration, not a live service connection. House of Veritas
remains the asset and sale authority. In OmniPost, the signed-in owner opens **Campaigns →
Import a House of Veritas sale draft**, pastes their portable JSON, confirms authority and
creates or reopens an editable draft. No AI calls, publishing, scheduling, download, buyer
message, or sale-state mutation takes place. The existing campaign review and approval gate
still applies to supported social posts; manual Marketplace, Gumtree and WhatsApp channels
remain manual and are never mapped to hosted publishers.

Example (synthetic):

```json
{
  "schemaVersion": 1,
  "source": "house-of-veritas",
  "assetId": "asset-example",
  "listingId": "listing-example",
  "saleVersion": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "businessContextRef": "hov",
  "publicReference": "S-0123456789ABCDEF",
  "title": "Used wooden chair",
  "description": "Good condition. Collection by arrangement.",
  "priceCents": 12550,
  "currency": "ZAR",
  "condition": "good",
  "publicCta": "https://wa.me/message/ABCD1234",
  "mediaRefs": [],
  "allowedDestinations": ["whatsapp"]
}
```

The SHA-256 saleVersion is opaque to OmniPost and must change upstream when approved sale
data changes. It is **not an authenticity proof**. The manual envelope is untrusted; no
claim authorizes any lookup in House of Veritas or binds the OmniPost user to an external
business. The destination is always the verified signed-in OmniPost account. Do not paste
private photos, buyer details, credentials or personal contact details. Only the optional
explicit business wa.me CTA is carried into the public text. The validator rejects unknown
fields, URL/file media references, links or obvious raw contact details in listing text and
invalid money/IDs. Free prose still requires human review; no automatic PII detector is
claimed. Vetted media labels, if supplied, are private campaign notes only and never
attached or downloaded. Attach explicitly selected approved media in regular campaign review.

The identity of a local draft is a digest of source, business context, asset, listing and
sale revision, scoped by the local user ID. Its first immutable version stores a digest of
the normalized entire import envelope. A retry of identical input returns the latest
existing version without overwriting edits or approvals. The same identity with different
input or a non-import collision returns 409. A changed sale version yields a new draft with
no approval or queue entries. Older campaigns and posts are **not** changed automatically;
the owner must review/withdraw obsolete or sold-item material before distributing a new
revision. Imported destinations describe the initial draft, not a cross-product authorization
policy; ordinary campaign editing is still owned by the signed-in account.

Acceptance before release: a real seller exports approved, redacted sale data; initial
import, same-version retry, changed-version import and second-account isolation pass with
the deployed database; no manual marketplace/WhatsApp publishing occurs; existing current
version approval remains required for any hosted social adaptation; no private media link
or raw contact is displayed or fetched; seller confirms price, availability and destination.
No sign-in issuer, deployment settings or product resources are changed in this slice.
