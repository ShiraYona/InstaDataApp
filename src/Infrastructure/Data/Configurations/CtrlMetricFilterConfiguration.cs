using InstaDataApp.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace InstaDataApp.Infrastructure.Data.Configurations;

public class CtrlMetricFilterGroupConfiguration : IEntityTypeConfiguration<CtrlMetricFilterGroup>
{
    public void Configure(EntityTypeBuilder<CtrlMetricFilterGroup> b)
    {
        b.ToTable("CTRL_MetricFilterGroups");
        b.HasKey(x => x.GroupID);
        b.Property(x => x.GroupID).HasColumnName("GroupID").ValueGeneratedOnAdd();
        b.Property(x => x.MetricID).HasColumnName("MetricID");
        b.Property(x => x.ParentGroupID).HasColumnName("ParentGroupID");
        b.Property(x => x.GroupOrder).HasColumnName("GroupOrder");
        b.Property(x => x.LogicalOperator)
            .HasColumnName("LogicalOperator")
            .HasMaxLength(3)
            .IsRequired()
            .HasDefaultValue("AND");

        b.HasOne<CtrlMetric>()
            .WithMany()
            .HasForeignKey(x => x.MetricID)
            .OnDelete(DeleteBehavior.Cascade);

        b.HasOne<CtrlMetricFilterGroup>()
            .WithMany(x => x.Children)
            .HasForeignKey(x => x.ParentGroupID)
            .OnDelete(DeleteBehavior.NoAction);

        b.HasMany(x => x.Filters)
            .WithOne()
            .HasForeignKey(x => x.GroupID)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public class CtrlMetricFilterConfiguration : IEntityTypeConfiguration<CtrlMetricFilter>
{
    public void Configure(EntityTypeBuilder<CtrlMetricFilter> b)
    {
        b.ToTable("CTRL_MetricFilters");
        b.HasKey(x => x.FilterID);
        b.Property(x => x.FilterID).HasColumnName("FilterID").ValueGeneratedOnAdd();
        b.Property(x => x.GroupID).HasColumnName("GroupID");
        b.Property(x => x.FieldID).HasColumnName("FieldID");
        b.Property(x => x.OperatorID).HasColumnName("OperatorID");
        b.Property(x => x.FilterValue).HasColumnName("FilterValue").HasMaxLength(400);
        b.Property(x => x.DisplayOrder).HasColumnName("DisplayOrder");

        b.HasOne<CtrlDataSourceField>()
            .WithMany()
            .HasForeignKey(x => x.FieldID)
            .OnDelete(DeleteBehavior.NoAction);

        b.HasOne<CtrlFilterOperator>()
            .WithMany()
            .HasForeignKey(x => x.OperatorID)
            .OnDelete(DeleteBehavior.NoAction);

        b.HasMany(x => x.Values)
            .WithOne()
            .HasForeignKey(x => x.FilterID)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public class CtrlMetricFilterValueConfiguration : IEntityTypeConfiguration<CtrlMetricFilterValue>
{
    public void Configure(EntityTypeBuilder<CtrlMetricFilterValue> b)
    {
        b.ToTable("CTRL_MetricFilterValues");
        b.HasKey(x => new { x.FilterID, x.Value });
        b.Property(x => x.FilterID).HasColumnName("FilterID");
        b.Property(x => x.Value).HasColumnName("Value").HasMaxLength(400);
        b.Property(x => x.DisplayOrder).HasColumnName("DisplayOrder");
    }
}

public class CtrlFilterValueListConfiguration : IEntityTypeConfiguration<CtrlFilterValueList>
{
    public void Configure(EntityTypeBuilder<CtrlFilterValueList> b)
    {
        b.ToTable("CTRL_FilterValueLists");
        b.HasKey(x => x.ListID);
        b.Property(x => x.ListID).HasColumnName("ListID").ValueGeneratedOnAdd();
        b.Property(x => x.FieldID).HasColumnName("FieldID");
        b.Property(x => x.ListSourceType).HasColumnName("ListSourceType").HasMaxLength(10).IsRequired();
        b.Property(x => x.CatalogSourceID).HasColumnName("CatalogSourceID");
        b.Property(x => x.ValueFieldID).HasColumnName("ValueFieldID");
        b.Property(x => x.LabelFieldID).HasColumnName("LabelFieldID");

        b.HasMany(x => x.Values)
            .WithOne()
            .HasForeignKey(x => x.ListID)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public class CtrlFilterListValueConfiguration : IEntityTypeConfiguration<CtrlFilterListValue>
{
    public void Configure(EntityTypeBuilder<CtrlFilterListValue> b)
    {
        b.ToTable("CTRL_FilterListValues");
        b.HasKey(x => new { x.ListID, x.Value });
        b.Property(x => x.ListID).HasColumnName("ListID");
        b.Property(x => x.Value).HasColumnName("Value").HasMaxLength(400);
        b.Property(x => x.Label).HasColumnName("Label").HasMaxLength(400).IsRequired();
        b.Property(x => x.DisplayOrder).HasColumnName("DisplayOrder");
    }
}
