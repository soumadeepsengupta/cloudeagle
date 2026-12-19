<!-- source: https://developer.calendly.com/api-docs/overview/rate-limits.md -->

# Rate Limits

Calendly's API uses **user-based rate limiting** to ensure service quality, system stability, and fair usage across customers.

## Current Rate Limits

| Billing Tier | Rate Limit                       |
| ------------ | -------------------------------- |
| Paid Plans   | 500 requests per user per minute |
| Free Plan    | 50 requests per user per minute  |

> **Note**
>
> * These limits apply to both direct API calls and calls made through third-party integrations.
> * Rate limits are enforced per user.
> * Only 8 OAuth tokens per user can be requested within a span of 1 minute.

## Endpoint Specific Rate Limits

| Endpoint             | Billing Tier                | Rate Limit                       |
| -------------------- | --------------------------- | -------------------------------- |
| Create Event Invitee | Free                        | 5 requests per user per day      |
| Create Event Invitee | Trial                       | 5 requests per user per day      |
| Create Event Invitee | Paid, Non-Enterprise        | 10 requests per user per minute  |
| Create Event Invitee | Paid, Non-Enterprise        | 50 requests per user per hour    |
| Create Event Invitee | Paid, Non-Enterprise        | 100 requests per user per day    |
| Create Event Invitee | Enterprise                  | 500 requests per user per minute |
| Delete Contact       | Plans with the Contacts API | 20 requests per user per minute  |

The Delete Contact limit counts all Contact deletes for the user, from the API and from the Calendly app.

## Behavior When Rate Limits Are Exceeded

If you exceed your allowed rate limit, the Calendly API will respond with:

```json
HTTP/2 429 Too Many Requests
Date: Wed, 10 Jan 2024 12:00:00 GMT
Content-Type: application/json
X-RateLimit-Limit: {your limit}
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 60
```

All responses include the following headers:

| Header                  | Description                                                     |
| ----------------------- | --------------------------------------------------------------- |
| `X-RateLimit-Limit`     | Your rate limit ceiling                                         |
| `X-RateLimit-Remaining` | Number of requests left in the current window                   |
| `X-RateLimit-Reset`     | Number of seconds until the limit resets (typically 60 seconds) |

The `X-RateLimit-*` headers show your general rate limit. They do not show the Delete Contact limit. A `429` response from the Delete Contact limit can include a `Retry-After` header. Its value is the number of seconds to wait. When the header is present, use it and not `X-RateLimit-Reset`.

## Best Practices

* Use the `X-RateLimit-Remaining` and `X-RateLimit-Reset` headers to monitor and manage your API usage.
* If you receive a `429` response, wait until the `X-RateLimit-Reset` time has elapsed before retrying.
* Implement **exponential backoff** or **retry-after** logic to gracefully handle retries.