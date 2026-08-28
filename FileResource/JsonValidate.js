// Validates the request body against the JSON schema in the jsonSchema
// variable, set directly by SetJsonSchema - no KVM, no encoding. Reads
// "message" rather than "request" so the same step also works in a custom
// (conditional) request flow, not just the PreFlow.
(function () {

    function parseSchema(value) {
        try { return JSON.parse(value); } catch (e) {}
        return null;
    }

    // tv4 reports a missing required property against the object that was
    // supposed to contain it, so dataPath is "" for a top-level field and the
    // property name lives only in params.key. Extra-property errors are
    // already prefixed with the offending key by tv4, which is why those
    // showed a path and missing ones did not - append the key to even it out.
    function errorPath(err) {
        var path = String(err.dataPath || "");
        var key = err.params && err.params.key;
        // 302 OBJECT_REQUIRED, 304 OBJECT_DEPENDENCY_KEY
        if (key && (err.code === 302 || err.code === 304)) {
            path += "/" + key;
        }
        return path;
    }

    function verdict(valid, code, dataPath, schemaPath, msg) {
        context.setVariable("validRequest", valid);
        context.setVariable("tv4ErrorCode", code);
        context.setVariable("tv4ErrorDataPath", dataPath);
        context.setVariable("tv4ErrorSchemaPath", schemaPath);
        context.setVariable("ERRORMSG", msg);
    }

    function skip(reason) {
        verdict(true, "", "", "", "");
        context.setVariable("jsonValidationSkipped", true);
        context.setVariable("jsonValidationSkipReason", reason);
    }

    // Reset on every step, so a verdict left over from an earlier attachment
    // point in the same transaction can never be mistaken for this one's.
    verdict(true, "", "", "", "");
    context.setVariable("jsonValidationSkipped", false);
    context.setVariable("jsonValidationSkipReason", "");

    // context.flow is one of PROXY_REQ_FLOW, PROXY_RESP_FLOW, TARGET_REQ_FLOW or
    // TARGET_RESP_FLOW - used only to word messages correctly, not to pick a key.
    var direction = String(context.flow || "").indexOf("RESP") !== -1
        ? "response" : "request";
    var strict = String(context.getVariable("jsonValidationStrict")) === "true";

    var raw = context.getVariable("jsonSchema");
    if (!raw) {
        var absent = "The jsonSchema variable is empty - check SetJsonSchema " +
            "(or your own step) ran before this one";
        if (strict) { verdict(false, "SCHEMA_MISSING", "", "", absent); } else { skip(absent); }
        return;
    }

    var schema = parseSchema(String(raw));
    if (schema === null) {
        verdict(false, "SCHEMA_INVALID", "", "",
            "The jsonSchema variable does not contain valid JSON");
        return;
    }

    var body = context.getVariable("message.content");
    body = (body === null || body === undefined) ? "" : String(body);
    if (body.replace(/^\s+|\s+$/g, "") === "") {
        // Nothing to validate - a bodiless GET, a 204, and so on. Attaching this
        // chain to a broad flow must not turn those into faults.
        skip("Empty " + direction + " body");
        return;
    }

    var data;
    try {
        data = JSON.parse(body);
    } catch (e) {
        verdict(false, "PARSE_ERROR", "", "",
            "The " + direction + " body is not well-formed JSON: " + e.message);
        return;
    }

    // validateResult keeps the outcome local, unlike the shared tv4.error global
    // which would survive across two attachment points in one transaction.
    var result = tv4.validateResult(data, schema);
    if (result.valid) { return; }

    var err = result.error || {};
    verdict(false, err.code, errorPath(err), err.schemaPath, err.message);
})();
