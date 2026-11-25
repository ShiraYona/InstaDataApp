using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace InstaDataApp.Infrastructure.Migrations
{
    public partial class Add_LastTaskView : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "LastTaskView",
                table: "CTRL_UserDisplaySettings",
                type: "nvarchar(20)",
                maxLength: 20,
                nullable: true);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "LastTaskView",
                table: "CTRL_UserDisplaySettings");
        }
    }
}
