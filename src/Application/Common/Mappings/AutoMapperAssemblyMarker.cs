namespace InstaDataApp.Application.Common.Mappings;

/// <summary>
/// Anchor type for AutoMapper 15's assembly scanning: the package no longer
/// takes an <see cref="System.Reflection.Assembly"/> in <c>AddAutoMapper</c>,
/// so the caller passes this type from the Application assembly instead.
/// </summary>
public sealed class AutoMapperAssemblyMarker;
