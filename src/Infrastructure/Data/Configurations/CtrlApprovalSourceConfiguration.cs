using InstaDataApp.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace InstaDataApp.Infrastructure.Data.Configurations;

public class CtrlApprovalSourceConfiguration : IEntityTypeConfiguration<CtrlApprovalSource>
{
    public void Configure(EntityTypeBuilder<CtrlApprovalSource> b)
    {
        b.ToTable("CTRL_ApprovalSource");
        b.HasKey(x => x.ApprovalSourceID);
        b.Property(x => x.ApprovalSourceID).ValueGeneratedOnAdd();
        b.Property(x => x.SourceName).HasMaxLength(200).IsRequired();
        b.Property(x => x.SourceType).HasMaxLength(20).IsRequired();
        b.Property(x => x.UserName).HasMaxLength(256);
        b.Property(x => x.CreatedDate).HasColumnType("datetime2");
        b.HasIndex(x => new { x.UserName, x.SourceType, x.SourceName }).IsUnique();
    }
}
