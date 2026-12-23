using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public static class MetricFilterJson
{
    private static readonly JsonSerializerOptions Options = new()
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public static string Serialize(MetricFilterNodeDto node) =>
        JsonSerializer.Serialize(ToPayload(node), Options);

    private static object ToPayload(MetricFilterNodeDto node)
    {
        if (string.Equals(node.Kind, MetricFilterNodeDto.KindCondition, StringComparison.OrdinalIgnoreCase))
        {
            return new
            {
                Kind = MetricFilterNodeDto.KindCondition,
                FieldId = node.FieldId,
                OperatorCode = node.OperatorCode,
                Value = node.Values.Count > 0 ? null : node.Value,
                Values = node.Values.Count > 0 ? node.Values : null
            };
        }

        return new
        {
            Kind = MetricFilterNodeDto.KindGroup,
            Logic = string.Equals(node.Logic, "OR", StringComparison.OrdinalIgnoreCase) ? "OR" : "AND",
            Children = node.Children.Select(ToPayload).ToList()
        };
    }
}
