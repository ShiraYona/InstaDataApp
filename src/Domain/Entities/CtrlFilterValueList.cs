namespace InstaDataApp.Domain.Entities;

public class CtrlFilterValueList
{
    public int ListID { get; set; }

    public int FieldID { get; set; }

    public string ListSourceType { get; set; } = string.Empty;

    public int? CatalogSourceID { get; set; }

    public int? ValueFieldID { get; set; }

    public int? LabelFieldID { get; set; }

    public List<CtrlFilterListValue> Values { get; set; } = new();
}
