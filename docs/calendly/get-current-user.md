<!-- source: https://developer.calendly.com/api-docs/calendly-api/users/get-current-user.md -->

# Get current user

GET https://api.calendly.com/users/me

Returns basic information about your user account.

> `users:read`

Reference: https://developer.calendly.com/api-docs/calendly-api/users/get-current-user

## Authentication

- `Authorization` header (bearer token, required) — OAuth 2.0
- `Authorization` header (bearer token, required) — Personal Access Token

## Response

### 200

OK

- `resource` (User, required) — Information about the user.

## Errors

### 401 Unauthorized Error

Cannot authenticate caller

- `title` (enum, required)
  - Allowed values: `Unauthenticated`
- `message` (enum, required)
  - Allowed values: `The access token is invalid`, `The access token expired`, `The access token was revoked`
- `details` (list of ErrorResponseDetailsItem, optional)

### 403 Forbidden Error

Permission denied or insufficient scope

- `Get-current-userRequestForbiddenError`
  - GetCurrentUserRequestForbiddenError0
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

### User

Information about the user.

- `uri` (string, required) — Canonical reference (unique identifier) for the user
- `name` (string, required) — The user's name (human-readable format)
- `slug` (string, required) — The portion of URL for the user's scheduling page (where invitees book sessions), rendered in a human-readable format
- `email` (string, required) — The user's email address
- `scheduling_url` (string, required) — The URL of the user's Calendly landing page (that lists all the user's event types)
- `timezone` (string, required) — The time zone to use when presenting time to the user
- `avatar_url` (string, required, nullable) — The URL of the user's avatar (image)
- `created_at` (string, required) — The moment when the user's record was created (e.g. "2020-01-02T03:04:05.678123Z")
- `updated_at` (string, required) — The moment when the user's record was last updated (e.g. "2020-01-02T03:04:05.678123Z")
- `current_organization` (string, required) — A unique reference to the user's current organization
- `resource_type` (string, required) — Resource type to support polymorphic associations.
- `locale` (enum, required) — The user's language preference
  - Allowed values: `en`, `fr`, `es`, `de`, `pt`, `ps`
- `time_notation` (enum, optional, default: 12h) — Time notation used by the user. Accepts "12h" or "24h" as a value.
  - Allowed values: `12h`, `24h`

### ErrorResponseDetailsItem

- `message` (string, required)
- `parameter` (string, optional)
- `code` (string, optional)

### GetCurrentUserRequestForbiddenError0

Error Object

- `title` (enum, required)
  - Allowed values: `Permission Denied`
- `message` (enum, required)
  - Allowed values: `You do not have permission to access this resource.`, `You do not have permission`
- `details` (list of ErrorResponseDetailsItem, optional)

### InsufficientScopeError

Caller does not have required oauth scopes

- `title` (enum, required)
  - Allowed values: `Insufficient scope`
- `message` (enum, required)
  - Allowed values: `This operation requires the scopes listed in the 'required_scopes' array.`
- `required_scopes` (list of string, required)

## Examples

**Response**

```json
{
  "resource": {
    "uri": "https://api.calendly.com/users/AAAAAAAAAAAAAAAA",
    "name": "John Doe",
    "slug": "acmesales",
    "email": "user@example.com",
    "scheduling_url": "https://calendly.com/acmesales",
    "timezone": "America/New York",
    "avatar_url": "https://01234567890.cloudfront.net/uploads/user/avatar/0123456/a1b2c3d4.png",
    "created_at": "2019-01-02T03:04:05.678123Z",
    "updated_at": "2019-08-07T06:05:04.321123Z",
    "current_organization": "https://api.calendly.com/organizations/AAAAAAAAAAAAAAAA",
    "resource_type": "User",
    "locale": "en",
    "time_notation": "12h"
  }
}
```

**SDK Code**

```python User
import requests

url = "https://api.calendly.com/users/me"

headers = {"Authorization": "Bearer <token>"}

response = requests.get(url, headers=headers)

print(response.json())
```

```javascript User
const url = 'https://api.calendly.com/users/me';
const options = {method: 'GET', headers: {Authorization: 'Bearer <token>'}};

try {
  const response = await fetch(url, options);
  const data = await response.json();
  console.log(data);
} catch (error) {
  console.error(error);
}
```

```go User
package main

import (
	"fmt"
	"net/http"
	"io"
)

func main() {

	url := "https://api.calendly.com/users/me"

	req, _ := http.NewRequest("GET", url, nil)

	req.Header.Add("Authorization", "Bearer <token>")

	res, _ := http.DefaultClient.Do(req)

	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)

	fmt.Println(res)
	fmt.Println(string(body))

}
```

```ruby User
require 'uri'
require 'net/http'

url = URI("https://api.calendly.com/users/me")

http = Net::HTTP.new(url.host, url.port)
http.use_ssl = true

request = Net::HTTP::Get.new(url)
request["Authorization"] = 'Bearer <token>'

response = http.request(request)
puts response.read_body
```

```java User
import com.mashape.unirest.http.HttpResponse;
import com.mashape.unirest.http.Unirest;

HttpResponse<String> response = Unirest.get("https://api.calendly.com/users/me")
  .header("Authorization", "Bearer <token>")
  .asString();
```

```php User
<?php
require_once('vendor/autoload.php');

$client = new \GuzzleHttp\Client();

$response = $client->request('GET', 'https://api.calendly.com/users/me', [
  'headers' => [
    'Authorization' => 'Bearer <token>',
  ],
]);

echo $response->getBody();
```

```csharp User
using RestSharp;

var client = new RestClient("https://api.calendly.com/users/me");
var request = new RestRequest(Method.GET);
request.AddHeader("Authorization", "Bearer <token>");
IRestResponse response = client.Execute(request);
```

```swift User
import Foundation

let headers = ["Authorization": "Bearer <token>"]

let request = NSMutableURLRequest(url: NSURL(string: "https://api.calendly.com/users/me")! as URL,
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