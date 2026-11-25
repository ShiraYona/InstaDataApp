IF COL_LENGTH('dbo.CTRL_UserDisplaySettings', 'LastTaskView') IS NULL
BEGIN
    ALTER TABLE [dbo].[CTRL_UserDisplaySettings]
    ADD [LastTaskView] nvarchar(20) NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM [dbo].[__EFMigrationsHistory]
               WHERE [MigrationId] = N'20261125120000_Add_LastTaskView')
BEGIN
    INSERT INTO [dbo].[__EFMigrationsHistory] ([MigrationId], [ProductVersion])
    VALUES (N'20261125120000_Add_LastTaskView', N'10.0.13');
END
GO
