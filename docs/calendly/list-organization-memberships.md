<!-- source: https://developer.calendly.com/api-docs/calendly-api/organizations/list-organization-memberships.md -->

# List Organization Memberships

GET https://api.calendly.com/organization_memberships

Use this to list the Organization Memberships for all users belonging to an organization, use:

* `user` to look up a user's membership in an organization

* `organization` to look up all users that belong to the organization

This endpoint can also be used to retrieve your organization URI.

> `organizations:read`

Reference: https://developer.calendly.com/api-docs/calendly-api/organizations/list-organization-memberships

## Authentication

- `Authorization` header (bearer token, required) — OAuth 2.0
- `Authorization` header (bearer token, required) — Personal Access Token

## Request

### Query parameters

- `page_token` (string, optional) — The token to pass to get the next or previous portion of the collection
- `count` (integer, optional, default: 20) — The number of rows to return
- `email` (string, optional) — Indicates if the results should be filtered by email address
- `organization` (string, optional) — Indicates if the results should be filtered by organization
- `user` (string, optional) — Indicates if the results should be filtered by user
- `role` (enum, optional) — Indicates if the results should be filtered by role
  - Allowed values: `owner`, `admin`, `user`

## Response

### 200

OK

- `collection` (list of OrganizationMembership, required)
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

Caller not authorized to perform this action or insufficient scope

- `List-organization-membershipsRequestForbiddenError`
  - UserNotInOrgGenericError: UserNotInOrgGenericError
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

### OrganizationMembership

- `uri` (string, required) — Canonical reference (unique identifier) for the membership
- `role` (enum, required) — The user's role in the organization
  - Allowed values: `user`, `admin`, `owner`
- `user` (OrganizationMembershipUser, required) — Information about the user.
- `organization` (string, required) — A unique reference to the organization
- `updated_at` (string, required) — The moment when the membership record was last updated (e.g. "2020-01-02T03:04:05.678123Z")
- `created_at` (string, required) — The moment when the membership record was created (e.g. "2020-01-02T03:04:05.678123Z")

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

### UserNotInOrgGenericError

Caller not authorized to perform this action

- `details` (list of ErrorResponseDetailsItem, optional)
- `message` (string, optional)
- `title` (enum, optional)
  - Allowed values: `Permission Denied`

### InsufficientScopeError

Caller does not have required oauth scopes

- `title` (enum, required)
  - Allowed values: `Insufficient scope`
- `message` (enum, required)
  - Allowed values: `This operation requires the scopes listed in the 'required_scopes' array.`
- `required_scopes` (list of string, required)

### OrganizationMembershipUser

Information about the user.

- `uri` (string, required) — Canonical reference (unique identifier) for the user
- `name` (string, required) — The user's name (human-readable format)
- `slug` (string, required) — The portion of URL for the user's scheduling page (where invitees book sessions), rendered in a human-readable format
- `email` (string, required) — The user's email address
- `scheduling_url` (string, required) — The URL of the user's Calendly landing page (that lists all the user's event types)
- `timezone` (string, required) — The time zone to use when presenting time to the user
- `avatar_url` (string, required, nullable) — The URL of the user's avatar (image)
- `locale` (enum, required) — The user's language preference
  - Allowed values: `en`, `fr`, `es`, `de`, `pt`, `ps`
- `created_at` (string, required) — The moment when the user's record was created (e.g. "2020-01-02T03:04:05.678123Z")
- `updated_at` (string, required) — The moment when the user's record was last updated (e.g. "2020-01-02T03:04:05.678123Z")

## Examples

**Response**

```json
{
  "collection": [
    {
      "uri": "https://api.calendly.com/organization_memberships/AAAAAAAAAAAAAAAA",
      "role": "admin",
      "user": {
        "uri": "https://api.calendly.com/users/AAAAAAAAAAAAAAAA",
        "name": "John Doe",
        "slug": "acmesales",
        "email": "test@example.com",
        "scheduling_url": "https://calendly.com/acmesales",
        "timezone": "America/New York",
        "avatar_url": "https://01234567890.cloudfront.net/uploads/user/avatar/0123456/a1b2c3d4.png",
        "locale": "en",
        "created_at": "2019-01-02T03:04:05.678123Z",
        "updated_at": "2019-08-07T06:05:04.321123Z",
        "time_notation": "12h"
      },
      "organization": "https://api.calendly.com/organizations/AAAAAAAAAAAAAAAA",
      "updated_at": "2019-08-07T06:05:04.321123Z",
      "created_at": "2019-01-02T03:04:05.678123Z"
    }
  ],
  "pagination": {
    "count": 20,
    "next_page": "https://api.calendly.com/organization_memberships/AAAAAAAAAAAAAAAA?count=1&page_token=sNjq4TvMDfUHEl7zHRR0k0E1PCEJWvdi",
    "previous_page": "https://api.calendly.com/organization_memberships/AAAAAAAAAAAAAAAA?count=1&page_token=VJs2rfDYeY8ahZpq0QI1O114LJkNjd7H",
    "next_page_token": "sNjq4TvMDfUHEl7zHRR0k0E1PCEJWvdi",
    "previous_page_token": "VJs2rfDYeY8ahZpq0QI1O114LJkNjd7H"
  }
}
```

**SDK Code**

```python Organization Memberships
import requests

url = "https://api.calendly.com/organization_memberships"

querystring = {"email":"user@example.com","organization":"https://api.calendly.com/organizations/AAAAAAAAAAAAAAAA","role":"owner","user":"https://api.calendly.com/users/AAAAAAAAAAAAAAAA"}

headers = {"Authorization": "Bearer <token>"}

response = requests.get(url, headers=headers, params=querystring)

print(response.json())
```

```javascript Organization Memberships
const url = 'https://api.calendly.com/organization_memberships?email=user%40example.com&organization=https%3A%2F%2Fapi.calendly.com%2Forganizations%2FAAAAAAAAAAAAAAAA&role=owner&user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FAAAAAAAAAAAAAAAA';
const options = {method: 'GET', headers: {Authorization: 'Bearer <token>'}};

try {
  const response = await fetch(url, options);
  const data = await response.json();
  console.log(data);
} catch (error) {
  console.error(error);
}
```

```go Organization Memberships
package main

import (
	"fmt"
	"net/http"
	"io"
)

func main() {

	url := "https://api.calendly.com/organization_memberships?email=user%40example.com&organization=https%3A%2F%2Fapi.calendly.com%2Forganizations%2FAAAAAAAAAAAAAAAA&role=owner&user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FAAAAAAAAAAAAAAAA"

	req, _ := http.NewRequest("GET", url, nil)

	req.Header.Add("Authorization", "Bearer <token>")

	res, _ := http.DefaultClient.Do(req)

	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)

	fmt.Println(res)
	fmt.Println(string(body))

}
```

```ruby Organization Memberships
require 'uri'
require 'net/http'

url = URI("https://api.calendly.com/organization_memberships?email=user%40example.com&organization=https%3A%2F%2Fapi.calendly.com%2Forganizations%2FAAAAAAAAAAAAAAAA&role=owner&user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FAAAAAAAAAAAAAAAA")

http = Net::HTTP.new(url.host, url.port)
http.use_ssl = true

request = Net::HTTP::Get.new(url)
request["Authorization"] = 'Bearer <token>'

response = http.request(request)
puts response.read_body
```

```java Organization Memberships
import com.mashape.unirest.http.HttpResponse;
import com.mashape.unirest.http.Unirest;

HttpResponse<String> response = Unirest.get("https://api.calendly.com/organization_memberships?email=user%40example.com&organization=https%3A%2F%2Fapi.calendly.com%2Forganizations%2FAAAAAAAAAAAAAAAA&role=owner&user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FAAAAAAAAAAAAAAAA")
  .header("Authorization", "Bearer <token>")
  .asString();
```

```php Organization Memberships
<?php
require_once('vendor/autoload.php');

$client = new \GuzzleHttp\Client();

$response = $client->request('GET', 'https://api.calendly.com/organization_memberships?email=user%40example.com&organization=https%3A%2F%2Fapi.calendly.com%2Forganizations%2FAAAAAAAAAAAAAAAA&role=owner&user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FAAAAAAAAAAAAAAAA', [
  'headers' => [
    'Authorization' => 'Bearer <token>',
  ],
]);

echo $response->getBody();
```

```csharp Organization Memberships
using RestSharp;

var client = new RestClient("https://api.calendly.com/organization_memberships?email=user%40example.com&organization=https%3A%2F%2Fapi.calendly.com%2Forganizations%2FAAAAAAAAAAAAAAAA&role=owner&user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FAAAAAAAAAAAAAAAA");
var request = new RestRequest(Method.GET);
request.AddHeader("Authorization", "Bearer <token>");
IRestResponse response = client.Execute(request);
```

```swift Organization Memberships
import Foundation

let headers = ["Authorization": "Bearer <token>"]

let request = NSMutableURLRequest(url: NSURL(string: "https://api.calendly.com/organization_memberships?email=user%40example.com&organization=https%3A%2F%2Fapi.calendly.com%2Forganizations%2FAAAAAAAAAAAAAAAA&role=owner&user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FAAAAAAAAAAAAAAAA")! as URL,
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