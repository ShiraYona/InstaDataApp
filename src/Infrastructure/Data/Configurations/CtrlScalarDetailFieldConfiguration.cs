using InstaDataApp.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace InstaDataApp.Infrastructure.Data.Configurations;

public class CtrlScalarDetailFieldConfiguration : IEntityTypeConfiguration<CtrlScalarDetailField>
{
    public void Configure(EntityTypeBuilder<CtrlScalarDetailField> b)
    {
        b.ToTable("CTRL_ScalarDetailFields");
        b.HasKey(x => new { x.SourceID, x.FieldID });
        b.Property(x => x.SourceID).ValueGeneratedNever();
        b.Property(x => x.FieldID).ValueGeneratedNever();
    }
}
