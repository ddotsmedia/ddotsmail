# SDKs

All three clients cover the same operations, retry only when it cannot cause a duplicate, and default to the production API at `https://api.ddotsmail.com`. Pass a base URL only to point at another deployment (for example a self-hosted one).

The packages are not yet published to npm, PyPI or Packagist. Until they are, install from the source repository at <https://github.com/ddotsmedia/ddotsmail> (`packages/sdk-node`, `sdks/python`, `sdks/php`), or call the REST API directly as shown in the [quickstart](quickstart.html).

## Naming

The product is **DdotsMail**. Technical identifiers keep the original `ddotmail` spelling and will not change without a transition period: the package `@ddotmail/node`, the client class `DdotMail`, the `DDOTMAIL_KEY` environment variable and the `ddotmail-id`, `ddotmail-timestamp` and `ddotmail-signature` webhook headers.

## Node.js

```js
import { DdotMail } from '@ddotmail/node';

const mail = new DdotMail(process.env.DDOTMAIL_KEY);
const sent = await mail.emails.send({
  from: 'Acme <hello@acme.dev>',
  to: ['you@example.com'],
  subject: 'Hello',
  text: 'It works.',
});
console.log(sent.id);
```

## Python

```python
from ddotmail import DdotMail

mail = DdotMail("ddm_...")
sent = mail.send_email({"from": "hello@acme.dev", "to": ["you@example.com"], "subject": "Hello", "text": "It works."})
print(sent["data"]["id"])
```

## PHP

```php
$mail = new DdotMail\Client('ddm_...');
$sent = $mail->sendEmail(['from' => 'hello@acme.dev', 'to' => ['you@example.com'], 'subject' => 'Hello', 'text' => 'It works.']);
echo $sent['data']['id'];
```

The Python and PHP clients are generated from the [OpenAPI document](openapi.json), so they always match the API.
