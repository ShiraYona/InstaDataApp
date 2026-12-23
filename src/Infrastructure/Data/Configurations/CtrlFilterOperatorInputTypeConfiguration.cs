using InstaDataApp.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace InstaDataApp.Infrastructure.Data.Configurations;

public class CtrlFilterOperatorInputTypeConfiguration : IEntityTypeConfiguration<CtrlFilterOperatorInputType>
{
    public void Configure(EntityTypeBuilder<CtrlFilterOperatorInputType> b)
    {
        b.ToTable("CTRL_FilterOperatorInputTypes");
        b.HasKey(x => new { x.OperatorID, x.InputType });
        b.Property(x => x.OperatorID).HasColumnName("OperatorID").ValueGeneratedNever();
        b.Property(x => x.InputType).HasColumnName("InputType").HasMaxLength(10).IsRequired();

        b.HasOne<CtrlFilterOperator>()
            .WithMany()
            .HasForeignKey(x => x.OperatorID)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
