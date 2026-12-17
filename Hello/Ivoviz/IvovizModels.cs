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
    string CategoryCode,
    double? Lat,
    double? Lng);

public sealed record IvovizDetailResponse(
    string Id,
    string PlaceId,
    string Name,
    int Year,
    double? Lat,
    double? Lng,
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
    string Group,
    int Order,
    int Samples,
    int? Violations,
    double? CompliancePercent,
    string? Median,
    string? Maximum,
    double? MedianValue,
    double? MaximumValue,
    bool HasViolation);

public sealed record IvovizHistoryResponse(
    string PlaceId,
    IReadOnlyList<IvovizHistoryEntryDto> History);

public sealed record IvovizHistoryEntryDto(
    int Year,
    string Id,
    string CategoryCode,
    string ShortLabel,
    string Color);

internal sealed record ParameterCatalogEntry(
    string Id,
    string Name,
    string? Unit,
    string? Description);

internal sealed record PlaceCoord(
    double Lat,
    double Lng);
