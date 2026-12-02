using InstaDataApp.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace InstaDataApp.Infrastructure.Data.Configurations;
public class UserDisplaySettingsConfiguration : IEntityTypeConfiguration<UserDisplaySettings>
{
    public void Configure(EntityTypeBuilder<UserDisplaySettings> builder)
    {
        builder.ToTable("CTRL_UserDisplaySettings");

        builder.HasKey(x => x.UserId);
        builder.Property(x => x.UserId)
            .HasColumnName("UserID")
            .HasMaxLength(128)
            .IsRequired();

        builder.Property(x => x.CardsPerRow)
            .HasColumnName("CardsPerRow")
            .IsRequired();

        builder.Property(x => x.PeriodCalculation)
            .HasColumnName("PeriodCalculation");

        builder.Property(x => x.LastTaskView)
            .HasColumnName("LastTaskView")
            .HasMaxLength(20)
            .IsRequired(false);

        builder.Property(x => x.UpdatedDate)
            .HasColumnName("UpdatedDate")
            .HasColumnType("datetime2")
            .IsRequired();
    }
}
