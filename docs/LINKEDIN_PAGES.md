# LinkedIn company Pages

OmniPost can post as a LinkedIn company Page as well as a person's own profile. It is off, and hidden from everyone, until LinkedIn approves the app and the switch below is on.

## A second LinkedIn app

LinkedIn grants Page posting through its Community Management API. That API [must be the only product on its app](https://learn.microsoft.com/en-us/linkedin/shared/linkedin-api-partner-support-guide), so it can't join the app used for profiles. Profile posting keeps its own app and keys, and nothing about it changes.

1. Create a new app in the LinkedIn Developer Portal, linked to the company's Page, and have a super admin of that Page verify it. Don't add any other product.
2. Request the **Community Management API**. LinkedIn reviews the company and the use case ([requirements](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review)). A rejected app can't apply again: it needs a new app.
3. Add the redirect address `<site>/api/platforms/linkedin-page/callback` under Auth.

| Access tier | Limits                                                                                                    | Meant for                                  |
| ----------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Development | 500 requests a day for the app, 100 for each person, no batch reads. Lasts up to 12 months                | Building and testing                       |
| Standard    | None listed. Needs a second review with a screen recording of the working connection and a post to a Page | Live use, including other companies' Pages |

## Settings

| Setting                             | From                                            | Meaning                                                     |
| ----------------------------------- | ----------------------------------------------- | ----------------------------------------------------------- |
| `LINKEDIN_PAGES_ENABLED`            | Variable `CELLADORE_LINKEDIN_PAGES_ENABLED`     | `true` switches Page posting on. Anything else keeps it off |
| `LINKEDIN_PAGES_CLIENT_ID`          | Key Vault secret `LINKEDIN-PAGES-CLIENT-ID`     | The second app's client ID                                  |
| `LINKEDIN_PAGES_CLIENT_SECRET`      | Key Vault secret `LINKEDIN-PAGES-CLIENT-SECRET` | The second app's client secret                              |
| `LINKEDIN_PAGES_OAUTH_REDIRECT_URI` | Set by the deploy                               | The callback address registered with LinkedIn               |

## How it works

- **Permissions:** `rw_organization_admin` lists the Pages the person administers, and `w_organization_social` posts as one. OmniPost asks for nothing about other LinkedIn members, and doesn't read comments, followers or profiles.
- **Choosing a Page:** with one Page, it is chosen straight away. With several, nothing can be posted until the person picks one. Super admins and content admins can post.
- **Posting and scheduling:** "LinkedIn Page" is a platform of its own, beside "LinkedIn". A scheduled post is bound to the Page it was approved for. If another Page is chosen first, the post fails instead of going out from the wrong Page.
- **Text only:** as with profiles, posts carry text and links, not images or video.
- **Reconnecting:** a login lasts about 60 days, then the card asks to reconnect. The same Page stays chosen.
- **Switching it off:** set the variable to anything but `true` and deploy. New posts can't be scheduled, scheduled ones fail with a clear message, and stored connections can still be removed.
