namespace Hello.Ivoviz;

public sealed record IvovizSummaryResponse(
    int Year,
    IReadOnlyList<int> Years,
    IReadOnlyList<IvovizCategoryDto> Categories,
    IReadOnlyList<IvovizSettlementDto> Settlements);

public sealed record IvovizCategoryDto(
    string Code,
    string Label,
    string ShortLabel,
    string Color,
    int Order,
    int Count);

public sealed record IvovizSettlementDto(
    string Id,
    string PlaceId,
    string Name,
    string CategoryCode);

public sealed record IvovizDetailResponse(
    string Id,
    string PlaceId,
    string Name,
    int Year,
    string CategoryCode,
    string CategoryLabel,
    string ShortLabel,
    string Color,
    IReadOnlyList<IvovizParameterResultDto> Params);

public sealed record IvovizParameterResultDto(
    string Id,
    string Name,
    string? Unit,
    string? Description,
    int Order,
    int Samples,
    int? Violations,
    double? CompliancePercent,
    string? Median,
    string? Maximum,
    bool HasViolation);

internal sealed record ParameterCatalogEntry(
    string Id,
    string Name,
    string? Unit,
    string? Description);
