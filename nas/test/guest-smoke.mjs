// Run only against the disposable Compose stack in CI.
import assert from 'node:assert/strict'
import { request } from 'node:http'

function visit(port, path, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = request({
            hostname: '127.0.0.1', port, path, method: body ? 'POST' : 'GET',
            headers: { host: port === 8789 ? 'guests.example.org' : 'private.example.org',
                'Content-Type': 'application/json', ...headers },
        }, res => {
            let text = ''
            res.on('data', chunk => { text += chunk })
            res.on('end', () => resolve({ code: res.statusCode, text, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] }))
        })
        req.on('error', reject)
        req.end(body && JSON.stringify(body))
    })
}
const manage = body => visit(8788, '/api/invites', body, { authorization: 'Bearer ' + process.env.GUEST_ADMIN_KEY })
assert.doesNotMatch((await visit(8788, '/')).text, /bike-guest/)
for (const path of ['/', '/index.html']) assert.match((await visit(8789, path)).text, /bike-guest/)
assert.equal((await visit(8789, '/brouter')).code, 403)
const created = await manage({ action: 'create', days: 30, label: 'CI' })
assert.equal(created.code, 200)
const { url, links } = JSON.parse(created.text)
const session = await visit(8789, '/api/guest/session', { key: new URL(url).hash.slice(8) })
assert.equal(session.code, 200)
const headers = { cookie: session.cookie }
assert.equal((await visit(8789, '/brouter', null, headers)).code, 200)
for (const path of ['/api/invites', '/api/tours', '/api/tours/sync', '/api/tiles']) {
    assert.equal((await visit(8789, path, null, headers)).code, 404)
    assert.equal((await visit(8789, path, {}, headers)).code, 404)
}
assert.equal((await manage({ action: 'revoke', id: links[0].id })).code, 200)
assert.equal((await visit(8789, '/brouter', null, headers)).code, 403)
