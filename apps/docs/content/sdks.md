# SDKs

All three clients cover the same operations and retry only when it cannot cause a duplicate.

## Node.js

```js
import { DdotMail } from '@ddotmail/node';

const mail = new DdotMail(process.env.DDOTMAIL_KEY, { baseUrl: process.env.DDOTMAIL_URL });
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

mail = DdotMail("ddm_...", base_url="http://localhost:4500")
sent = mail.send_email({"from": "hello@acme.dev", "to": ["you@example.com"], "subject": "Hello", "text": "It works."})
print(sent["data"]["id"])
```

## PHP

```php
$mail = new DdotMail\Client('ddm_...', 'http://localhost:4500');
$sent = $mail->sendEmail(['from' => 'hello@acme.dev', 'to' => ['you@example.com'], 'subject' => 'Hello', 'text' => 'It works.']);
echo $sent['data']['id'];
```

The Python and PHP clients are generated from the [OpenAPI document](openapi.json), so they always match the API.
