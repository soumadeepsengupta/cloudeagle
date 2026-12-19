<!-- source: https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-types.md -->

# List User's Event Types

GET https://api.calendly.com/event_types

Returns all Event Types associated with a specified User. Use:

* `organization` to look up all Event Types that belong to the organization

* `user` to look up a user's Event Types in an organization

Either `organization` or `user` are required query params when using this endpoint.

> `event_types:read`

Reference: https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-types

## Authentication

- `Authorization` header (bearer token, required) — OAuth 2.0
- `Authorization` header (bearer token, required) — Personal Access Token

## Request

### Query parameters

- `active` (boolean, optional) — Return only active event types if true, only inactive if false, or all event types if this parameter is omitted.
- `organization` (string, optional) — View available personal, team, and organization event types associated with the organization's URI.
- `user` (string, optional) — View available personal, team, and organization event types associated with the user's URI.
- `user_availability_schedule` (string, optional) — Used in conjunction with `user` parameter, returns a filtered list of Event Types that use the given primary availability schedule.
- `sort` (string, optional, default: name:asc) — Order results by the specified field and direction. Accepts comma-separated list of \{field}:\{direction} values.Supported fields are: name, position, created\_at, updated\_at. Sort direction is specified as: asc, desc.
- `admin_managed` (boolean, optional) — Return only admin managed event types if true, exclude admin managed event types if false, or include all event types if this parameter is omitted.
- `page_token` (string, optional) — The token to pass to get the next or previous portion of the collection
- `count` (integer, optional, default: 20) — The number of rows to return

## Response

### 200

OK

- `collection` (list of EventType, required)
- `pagination` (Pagination, required)

## Errors

### 400 Bad Request Error

Request is not valid

- `title` (enum, required)
  - Allowed values: `Invalid Argument`
- `message` (enum, required)
  - Allowed values: `The supplied parameters are invalid.`
- `details` (list of ErrorResponseDetailsItem, optional)

### 401 Unauthorized Error

Cannot authenticate caller

- `title` (enum, required)
  - Allowed values: `Unauthenticated`
- `message` (enum, required)
  - Allowed values: `The access token is invalid`, `The access token expired`, `The access token was revoked`
- `details` (list of ErrorResponseDetailsItem, optional)

### 403 Forbidden Error

Permission Denied or insufficient scope

- `List-event-typesRequestForbiddenError`
  - EventTypesError: EventTypesError
  - InsufficientScopeError: InsufficientScopeError

### 404 Not Found Error

Requested resource not found

- `title` (enum, required)
  - Allowed values: `Resource Not Found`
- `message` (enum, required)
  - Allowed values: `The server could not find the requested resource.`
- `details` (list of ErrorResponseDetailsItem, optional)

### 500 Internal Server Error

An error has occurred on the server

- `title` (enum, required)
  - Allowed values: `Internal Server Error`
- `message` (enum, required)
  - Allowed values: `The server encountered an unexpected condition that prevented it from fulfilling the request.`
- `details` (list of ErrorResponseDetailsItem, optional)

## Types

### EventType

A configuration for an Event Type

- `active` (boolean, required) — Indicates if the event is active or not.
- `admin_managed` (boolean, required) — Indicates if this event type is managed by an organization admin
- `booking_method` (enum, required) — Indicates if the event type is for a poll or an instant booking
  - Allowed values: `instant`, `poll`
- `color` (string, required) — The hexadecimal color value of the event type's scheduling page
- `created_at` (string, required) — The moment the event type was created (e.g. "2020-01-02T03:04:05.678123Z")
- `custom_questions` (list of EventTypeCustomQuestion, required)
- `deleted_at` (string, required, nullable) — The moment the event type was deleted (e.g. "2020-01-02T03:04:05.678123Z"). Since event types can be deleted but their scheduled events remain it's useful to fetch a deleted event type when you still require event type data for a scheduled event.
- `description_html` (string, required, nullable) — The event type's description (formatted with HTML)
- `description_plain` (string, required, nullable) — The event type's description (in non formatted text)
- `duration` (double, required) — The length of sessions booked with this event type
- `duration_options` (list of integer, required, nullable) — Array of duration options. Always null for adhoc event types.
- `start_time_increment` (integer, required, nullable) — How often available start times are offered, in minutes. For example, 15 offers 9:00, 9:15, 9:30. The value is `null` for one-off Event Types (`type` is `AdhocEventType`).
- `before_buffer` (integer, required) — Minutes blocked before each meeting so nothing is booked right up against it. 0 means no buffer.
- `after_buffer` (integer, required) — Minutes blocked after each meeting. 0 means no buffer.
- `internal_note` (string, required, nullable) — Contents of a note that may be associated with the event type
- `is_paid` (boolean, required)
- `kind` (enum, required) — Indicates if the event type is "solo" (belongs to an individual user) or "group"
  - Allowed values: `solo`, `group`
- `locale` (enum, required) — The locale on the event type, used to determine the language of the event type's scheduling page
  - Allowed values: `en`, `fr`, `es`, `de`, `nl`, `pt`, `it`, `uk`
- `locations` (list of LocationConfiguration, required, nullable) — Configuration information for each possible location for this Event Type
- `name` (string, required, nullable) — The event type name (in human-readable format)
- `pooling_type` (enum, required, nullable) — Indicates if the event type is "round robin" (alternates between hosts) or "collective" (invitees pick a time when all participants are available) or “multi-pool” (considers availability delineated by pools of participants) or "null" (the event type doesn’t consider the availability of a group participants)
  - Allowed values: `round_robin`, `collective`, `multi_pool`
- `position` (integer, required) — Position order of Event Type, starting with 0 (for display purposes)
- `profile` (Profile, required) — The publicly visible profile of a User or a Team that's associated with the Event Type (note: some Event Types don't have profiles)
- `scheduling_url` (string, required) — The URL of the user’s scheduling site where invitees book this event type
- `secret` (boolean, required) — Indicates if the event type is hidden on the owner's main scheduling page
- `slug` (string, required, nullable) — The portion of the event type's URL that identifies a specific web page (in a human-readable format)
- `type` (enum, required) — Indicates if the event type is "AdhocEventType" (ad hoc event) or "StandardEventType" (standard event type)
  - Allowed values: `StandardEventType`, `AdhocEventType`
- `updated_at` (string, required) — The moment the event type was last updated (e.g. "2020-01-02T03:04:05.678123Z")
- `uri` (string, required) — Canonical reference (unique identifier) for the event type
- `period_type` (enum, optional) — How the date range for bookings is calculated: - `fixed`: invitees can book only between `start_date` and `end_date`. - `moving`: invitees can book within a rolling window. Use `max_booking_time` to set the length of the window in minutes. Every calendar day counts toward the window. - `available_moving`: invitees can book within a rolling window. Use `max_booking_time` to set the length of the window in minutes. Only Monday through Friday count toward the window; weekends are excluded. - `unlimited`: invitees can book with no date range limit. [Shares](/api-docs/calendly-api/shares/create-share) use the same values. Only Update Event Type returns this field.
  - Allowed values: `available_moving`, `moving`, `fixed`, `unlimited`
- `max_booking_time` (integer, optional, nullable) — How far in the future invitees can book, in minutes. Applies when `period_type` is `moving` or `available_moving`. `null` when `period_type` is `fixed` or `unlimited`. Only Update Event Type returns this field.
- `start_date` (string, optional, nullable) — The first date that invitees can book when `period_type` is `fixed`. Format: `YYYY-MM-DD`. `null` when `period_type` is not `fixed`. Only Update Event Type returns this field.
- `end_date` (string, optional, nullable) — The last date that invitees can book when `period_type` is `fixed`. Format: `YYYY-MM-DD`. `null` when `period_type` is not `fixed`. Only Update Event Type returns this field.
- `min_booking_time` (integer, optional) — Minimum notice, in seconds. Invitees cannot book a meeting that starts sooner than this. 0 when there is no minimum notice. Applies to every `period_type`. Only Update Event Type returns this field.
- `locked_timezone` (string, optional, nullable) — The IANA time zone that invitees see times in, for example `America/Los_Angeles`. `null` when invitees see times in their own time zone. Only Update Event Type returns this field.

### Pagination

- `count` (integer, required) — The number of rows to return
- `next_page` (string, required, nullable) — URI to return the next page of an ordered list ("null" indicates no additional results are available)
- `previous_page` (string, required, nullable) — URI to return the previous page of an ordered list ("null" indicates no additional results are available)
- `next_page_token` (string, required, nullable) — Token to return the next page of an ordered list ("null" indicates no additional results are available)
- `previous_page_token` (string, required, nullable) — Token to return the previous page of an ordered list ("null" indicates no additional results are available)

### ErrorResponseDetailsItem

- `message` (string, required)
- `parameter` (string, optional)
- `code` (string, optional)

### EventTypesError

Permission Denied

- `title` (enum, optional)
  - Allowed values: `Permission Denied`
- `message` (enum, optional)
  - Allowed values: `This user is not in your organization`, `You do not have permission`, `You do not have permission to access this resource.`

### InsufficientScopeError

Caller does not have required oauth scopes

- `title` (enum, required)
  - Allowed values: `Insufficient scope`
- `message` (enum, required)
  - Allowed values: `This operation requires the scopes listed in the 'required_scopes' array.`
- `required_scopes` (list of string, required)

### EventTypeCustomQuestion

- `name` (string, required) — The custom question that the host created for the event type.
- `type` (enum, required) — The type of response that the invitee provides to the custom question; can be one or multiple lines of text, a phone number, or single- or multiple-select.
  - Allowed values: `string`, `text`, `phone_number`, `single_select`, `multi_select`
- `position` (integer, required) — The numerical position of the question on the event booking page after the name and email address fields.
- `enabled` (boolean, required) — true if the question created by the host is turned ON and visible on the event booking page; false if turned OFF and invisible on the event booking page.
- `required` (boolean, required) — true if a response to the question created by the host is required for invitees to book the event type; false if not required.
- `answer_choices` (list of string, required) — The invitee’s option(s) for single_select or multi_select type of responses.
- `include_other` (boolean, required) — true if the custom question lets invitees record a written response in addition to single-select or multiple-select type of responses; false if it doesn’t.
- `uuid` (string, optional) — The unique identifier of the custom question. It does not change when the question is renamed or moved. It is not included for a managed Event Type, for a member's copy of a managed Event Type, or in webhook payloads.

### LocationConfiguration

A configuration for an EventType's location

- `kind` (enum, optional)
  - Allowed values: `ask_invitee`, `custom`, `google_conference`, `gotomeeting_conference`, `inbound_call`, `microsoft_teams_conference`, `outbound_call`, `physical`, `webex_conference`, `zoom_conference`
- `location` (string, optional)
- `additional_info` (string, optional)
- `phone_number` (string, optional)

### Profile

The publicly visible profile of a User or a Team that's associated with the Event Type (note: some Event Types don't have profiles)

- `type` (enum, required) — Indicates if the profile belongs to a "user" (individual) or "team"
  - Allowed values: `User`, `Team`
- `name` (string, required) — Human-readable name for the profile of the user that's associated with the event type
- `owner` (string, required) — The unique reference to the user associated with the profile

## Examples

**Response**

```json
{
  "collection": [
    {
      "active": true,
      "admin_managed": false,
      "booking_method": "instant",
      "color": "#fff200",
      "created_at": "2019-01-02T03:04:05.678123Z",
      "custom_questions": [
        {
          "name": "Company Name",
          "type": "string",
          "position": 0,
          "enabled": true,
          "required": true,
          "answer_choices": [],
          "include_other": false,
          "uuid": "00000000-0000-4000-8000-000000000001"
        },
        {
          "name": "What would you like to discuss?",
          "type": "text",
          "position": 0,
          "enabled": true,
          "required": true,
          "answer_choices": [],
          "include_other": false,
          "uuid": "00000000-0000-4000-8000-000000000002"
        },
        {
          "name": "Number of employees",
          "type": "single_select",
          "position": 2,
          "enabled": true,
          "required": false,
          "answer_choices": [
            "1",
            "2-10",
            "11-20",
            "20+"
          ],
          "include_other": true,
          "uuid": "00000000-0000-4000-8000-000000000003"
        },
        {
          "name": "Multi-Select Question",
          "type": "multi_select",
          "position": 2,
          "enabled": true,
          "required": false,
          "answer_choices": [
            "Answer 1",
            "Answer 2",
            "Answer 3",
            "Answer 4"
          ],
          "include_other": true,
          "uuid": "00000000-0000-4000-8000-000000000004"
        },
        {
          "name": "Phone Number",
          "type": "phone_number",
          "position": 0,
          "enabled": true,
          "required": true,
          "answer_choices": [],
          "include_other": false,
          "uuid": "00000000-0000-4000-8000-000000000005"
        }
      ],
      "deleted_at": null,
      "description_html": "<p>15 Minute Meeting</p>",
      "description_plain": "15 Minute Meeting",
      "duration": 15,
      "duration_options": [
        1,
        13,
        15,
        720
      ],
      "start_time_increment": 15,
      "before_buffer": 0,
      "after_buffer": 15,
      "internal_note": "Internal note",
      "is_paid": false,
      "kind": "solo",
      "locale": "en",
      "locations": [
        {
          "kind": "inbound_call",
          "additional_info": "Additional information about location",
          "phone_number": "+ 380934567654"
        }
      ],
      "name": "15 Minute Meeting",
      "pooling_type": "round_robin",
      "position": 0,
      "profile": {
        "type": "User",
        "name": "Tamara Jones",
        "owner": "https://api.calendly.com/users/AAAAAAAAAAAAAAAA"
      },
      "scheduling_url": "https://calendly.com/acmesales",
      "secret": true,
      "slug": "acmesales",
      "type": "StandardEventType",
      "updated_at": "2019-08-07T06:05:04.321123Z",
      "uri": "https://api.calendly.com/event_types/AAAAAAAAAAAAAAAA"
    }
  ],
  "pagination": {
    "count": 20,
    "next_page": "https://api.calendly.com/event_types?count=1&page_token=sNjq4TvMDfUHEl7zHRR0k0E1PCEJWvdi",
    "previous_page": "https://api.calendly.com/event_types?count=1&page_token=VJs2rfDYeY8ahZpq0QI1O114LJkNjd7H",
    "next_page_token": "sNjq4TvMDfUHEl7zHRR0k0E1PCEJWvdi",
    "previous_page_token": "VJs2rfDYeY8ahZpq0QI1O114LJkNjd7H"
  }
}
```

**SDK Code**

```python Event types
import requests

url = "https://api.calendly.com/event_types"

querystring = {"sort":"name:asc"}

headers = {"Authorization": "Bearer <token>"}

response = requests.get(url, headers=headers, params=querystring)

print(response.json())
```

```javascript Event types
const url = 'https://api.calendly.com/event_types?sort=name%3Aasc';
const options = {method: 'GET', headers: {Authorization: 'Bearer <token>'}};

try {
  const response = await fetch(url, options);
  const data = await response.json();
  console.log(data);
} catch (error) {
  console.error(error);
}
```

```go Event types
package main

import (
	"fmt"
	"net/http"
	"io"
)

func main() {

	url := "https://api.calendly.com/event_types?sort=name%3Aasc"

	req, _ := http.NewRequest("GET", url, nil)

	req.Header.Add("Authorization", "Bearer <token>")

	res, _ := http.DefaultClient.Do(req)

	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)

	fmt.Println(res)
	fmt.Println(string(body))

}
```

```ruby Event types
require 'uri'
require 'net/http'

url = URI("https://api.calendly.com/event_types?sort=name%3Aasc")

http = Net::HTTP.new(url.host, url.port)
http.use_ssl = true

request = Net::HTTP::Get.new(url)
request["Authorization"] = 'Bearer <token>'

response = http.request(request)
puts response.read_body
```

```java Event types
import com.mashape.unirest.http.HttpResponse;
import com.mashape.unirest.http.Unirest;

HttpResponse<String> response = Unirest.get("https://api.calendly.com/event_types?sort=name%3Aasc")
  .header("Authorization", "Bearer <token>")
  .asString();
```

```php Event types
<?php
require_once('vendor/autoload.php');

$client = new \GuzzleHttp\Client();

$response = $client->request('GET', 'https://api.calendly.com/event_types?sort=name%3Aasc', [
  'headers' => [
    'Authorization' => 'Bearer <token>',
  ],
]);

echo $response->getBody();
```

```csharp Event types
using RestSharp;

var client = new RestClient("https://api.calendly.com/event_types?sort=name%3Aasc");
var request = new RestRequest(Method.GET);
request.AddHeader("Authorization", "Bearer <token>");
IRestResponse response = client.Execute(request);
```

```swift Event types
import Foundation

let headers = ["Authorization": "Bearer <token>"]

let request = NSMutableURLRequest(url: NSURL(string: "https://api.calendly.com/event_types?sort=name%3Aasc")! as URL,
                                        cachePolicy: .useProtocolCachePolicy,
                                    timeoutInterval: 10.0)
request.httpMethod = "GET"
request.allHTTPHeaderFields = headers

let session = URLSession.shared
let dataTask = session.dataTask(with: request as URLRequest, completionHandler: { (data, response, error) -> Void in
  if (error != nil) {
    print(error as Any)
  } else {
    let httpResponse = response as? HTTPURLResponse
    print(httpResponse)
  }
})

dataTask.resume()
```