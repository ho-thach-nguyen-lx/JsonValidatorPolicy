# ValidateJson — request JSON schema validation, per route

## Where this runs

This is a **Policy Template for SAP API Management** (part of SAP Integration
Suite).

The schema itself is hardcoded per route, directly in a policy.

## Setting it up in SAP API Management

1. **Zip the template.** Compress the contents of `PolicyTemplateContainer/`
   (`ValidateJson.xml`, `Policy/`, `FileResource/`) into a single zip — don't
   include `README.md` or `.git`.
2. **Import it.** In API Management, open **Develop → Policy Templates → Import**
   and select the zip.
3. **Create the API Proxy**, or open the one you already have pointing at the
   CPI iFlow (its target endpoint should be the iFlow's runtime URL).
4. **Apply the template.** On that proxy, go to **Policy Editor → Edit → Policy
   Template → Apply**, pick `ValidateJson`, and apply. This wires the PreFlow
   steps (`SetJsonSchema → CheckMalformedJson → ValidateJson → InvalidJson`)
   onto the proxy.
5. **Set the condition on `InvalidJson`** to `validRequest = false` (see
   [Setting step conditions in API Designer](#setting-step-conditions-in-api-designer)
   below) — the packaged template carries this automatically, but confirm it
   if you're wiring steps by hand instead of applying the template.
6. **Add more routes if needed** by following [Setting the schema per
   route](#setting-the-schema-per-route) below, then re-save the proxy.
7. **Deploy** the proxy to the environment you're targeting.
8. **Test** by calling the proxy with a body that violates the schema —
   expect a 400 with `ErrorDataPath` pointing at the bad field, from
   `InvalidJson`. A body that never reaches CPI at all confirms the policy
   ran before the target endpoint.

## How it picks its message

`CheckMalformedJson` and `JsonValidate.js` both target the `message` flow
variable rather than `request`. `message` resolves to whichever side of the
transaction the step is attached to, and unlike `request`/`response` it is in
scope everywhere — so the same steps work in a PreFlow or in a custom flow
without change.

## Setting the schema per route

`Policy/SetJsonSchema.xml` is an `AssignMessage` that assigns the raw JSON
schema text to one variable, `jsonSchema`:

```xml
<AssignVariable>
    <Name>jsonSchema</Name>
    <Value>{ ... the JSON schema ... }</Value>
</AssignVariable>
<IgnoreUnresolvedVariables>false</IgnoreUnresolvedVariables>
<AssignTo createNew="false" type="request">request</AssignTo>
```

The `AssignTo` is a no-op — SAP API Management's schema for `AssignMessage`
requires it even when the policy only sets a variable, so it reassigns the
request to itself. Only edit the `<Value>` above.

It must run before `ValidateJson`, which reads `jsonSchema` and validates
`message.content` against it directly — no lookup, no decoding.

**One route** — edit the `<Value>` in `SetJsonSchema.xml` to that route's
schema and leave the flow as shipped.

**Several routes, several schemas** — duplicate `SetJsonSchema.xml` per route
(e.g. `SetJsonSchema_Booking.xml`, its own `<Value>`), declare the duplicate as
an `AssignMessage` policy in `<policies>`, and attach it as the first step of
that route's conditional flow, in place of `SetJsonSchema`. `CheckMalformedJson`,
`ValidateJson` and `InvalidJson` need no changes — they act on whatever
`jsonSchema` was last set to. See the example below.

## Attaching to a custom flow

The policy template container format carries only `preFlow` placement, so
applying the template wires that one. To validate a second route with its own
schema, add a conditional flow in the API proxy — either in the policy editor,
or in `APIProxy/APIProxyEndPoint/default.xml` — with its own `SetJsonSchema`
step first:

```xml
<conditionalFlows>
    <conditionalFlow>
        <name>validateBooking</name>
        <request>
            <isRequest>true</isRequest>
            <steps>
                <step><policy_name>SetJsonSchema_Booking</policy_name><condition></condition><sequence>1</sequence></step>
                <step><policy_name>CheckMalformedJson</policy_name><condition></condition><sequence>2</sequence></step>
                <step><policy_name>ValidateJson</policy_name><condition></condition><sequence>3</sequence></step>
                <step><policy_name>InvalidJson</policy_name><condition>validRequest = false</condition><sequence>4</sequence></step>
            </steps>
        </request>
        <conditions>proxy.pathsuffix MatchesPath "/booking" AND (request.verb = "POST")</conditions>
        <readOnly>false</readOnly>
        <sequence>1</sequence>
    </conditionalFlow>
</conditionalFlows>
```

`SetJsonSchema_Booking` is a duplicate of `SetJsonSchema.xml` with its own
`<Value>`.

### Setting step conditions in API Designer

When you wire a flow by hand in API Designer instead of applying the packaged
template, each step you attach has its own **Condition** field — separate from
the policy's own settings — next to it in the step list. Before running that
step, API Management evaluates the condition: true or empty runs the step,
false skips it.

**`InvalidJson`'s Condition field must contain exactly:**

```
validRequest = false
```

`InvalidJson` is a `RaiseFault` — it always raises the 400 the moment it runs,
regardless of the body. Leave its condition blank and it runs on *every*
request, rejecting even a body that validated fine. This is the single most
common setup mistake with this template: order matters, but this condition is
what actually makes the last step conditional.

Leave the Condition field **empty** on the other three steps (`SetJsonSchema`,
`CheckMalformedJson`, `ValidateJson`) — they run unconditionally on every
request for that route.

## Behaviour

| Situation | Outcome |
| --- | --- |
| Body valid | `validRequest = true`, flow continues |
| Body fails the schema | `validRequest = false` → `InvalidJson` (400) |
| Body not well-formed JSON | rejected, `tv4ErrorCode = PARSE_ERROR` |
| Empty body (bodiless GET, 204) | **skipped**, `jsonValidationSkipped = true` |
| `jsonSchema` variable empty | **skipped**, reason in `jsonValidationSkipReason` |
| `jsonSchema` present but not valid JSON | rejected, `tv4ErrorCode = SCHEMA_INVALID` |

A missing schema skips rather than faults, by default — if `SetJsonSchema`
didn't run before `ValidateJson` (wrong order, or a route with no such step),
validation is silently off rather than the proxy breaking. Check
`jsonValidationSkipped` in the trace after deploying to confirm the schema
actually resolved. To fail closed instead, set `jsonValidationStrict` to
`"true"` in a step before `ValidateJson` — a missing schema then becomes a
fault with `tv4ErrorCode = SCHEMA_MISSING`.

## Variables

Set by the chain, readable in the trace:

- `jsonValidationSkipped` / `jsonValidationSkipReason`
- `validRequest`, `tv4ErrorCode`, `tv4ErrorDataPath`, `tv4ErrorSchemaPath`, `ERRORMSG`

Read as input:

- `jsonSchema` — the schema text, set by `SetJsonSchema` (or your own step)
- `jsonValidationStrict` — `"true"` to fault on a missing schema
