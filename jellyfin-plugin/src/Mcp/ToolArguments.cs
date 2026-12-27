using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Checks the arguments of a call against the part of JSON Schema that tools.json uses, and fills in the defaults.</summary>
public static class ToolArguments
{
    public static JsonObject Check(JsonNode? schema, JsonObject? given)
    {
        var args = new JsonObject();
        foreach (var (name, rule) in schema?["properties"] as JsonObject ?? [])
        {
            var value = given?[name] ?? rule!["default"];
            if (value is not null)
            {
                Check(name, rule!, value);
                args[name] = value.DeepClone();
            }
            else if (schema!["required"] is JsonArray required && required.Any(entry => (string?)entry == name))
            {
                throw Wrong(name, "is required");
            }
        }

        return args;
    }

    private static void Check(string name, JsonNode rule, JsonNode value)
    {
        var kind = value.GetValueKind();
        var valid = (string?)rule["type"] switch
        {
            "string" => kind == JsonValueKind.String,
            "boolean" => kind is JsonValueKind.True or JsonValueKind.False,
            "number" => kind == JsonValueKind.Number,
            "integer" => kind == JsonValueKind.Number && int.TryParse(value.ToJsonString(), out _),
            "array" => kind == JsonValueKind.Array && value.AsArray().All(entry => entry?.GetValueKind() == JsonValueKind.String),
            _ => true,
        };
        if (!valid)
        {
            throw Wrong(name, $"must be of type {rule["type"]}");
        }

        if (rule["enum"] is JsonArray options && options.All(option => (string?)option != (string?)value))
        {
            throw Wrong(name, $"must be one of {string.Join(", ", options)}");
        }

        if (rule["minLength"] is not null && string.IsNullOrWhiteSpace((string?)value))
        {
            throw Wrong(name, "must not be empty");
        }

        if (kind == JsonValueKind.Number)
        {
            var number = Number(value);
            if (number < Number(rule["minimum"], double.MinValue) || number > Number(rule["maximum"], double.MaxValue) || number <= Number(rule["exclusiveMinimum"], double.MinValue))
            {
                throw Wrong(name, "is out of range");
            }
        }
    }

    private static double Number(JsonNode? value, double fallback = 0) =>
        value is null ? fallback : double.Parse(value.ToJsonString(), System.Globalization.CultureInfo.InvariantCulture);

    private static UserException Wrong(string name, string problem) => new(StatusCodes.Status400BadRequest, $"{name} {problem}");
}
