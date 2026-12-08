export class VerifyUnavailable extends Error {}

async function request(resource, fields) {
  const { TWILIO_ACCOUNT_SID: account, TWILIO_AUTH_TOKEN: token, TWILIO_VERIFY_SERVICE_SID: service } = process.env
  if (!/^AC[0-9a-f]{32}$/i.test(account) || !token || !/^VA[0-9a-f]{32}$/i.test(service)) {
    throw new VerifyUnavailable('SMS verification is not configured.')
  }

  let response
  try {
    response = await fetch(`https://verify.twilio.com/v2/Services/${service}/${resource}`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${account}:${token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    console.error('Could not reach Twilio Verify.')
    throw new VerifyUnavailable('SMS verification is temporarily unavailable.')
  }

  if (resource === 'VerificationCheck' && [404, 429].includes(response.status)) return null
  if (!response.ok) {
    console.error(`Twilio Verify rejected ${resource} (HTTP ${response.status}).`)
    throw new VerifyUnavailable('SMS verification is temporarily unavailable.')
  }
  return response.json()
}

export function sendCode(phone) {
  return request('Verifications', { To: phone, Channel: 'sms' })
}

export async function checkCode(sid, phone, code) {
  const result = await request('VerificationCheck', { VerificationSid: sid, Code: code })
  return result?.status === 'approved' && result.to === phone && result.sid === sid
}
