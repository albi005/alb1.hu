using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Caching.Memory;

namespace Hello.Ivoviz;

public sealed partial class IvovizService : IDisposable
{
    private const string ApiBase = "https://ugyvitel.nngyk.gov.hu/kornyezetegeszsegugy/api/projections/";
    private static readonly TimeSpan YearsCacheTtl = TimeSpan.FromHours(6);
    private static readonly TimeSpan SummaryCacheTtl = TimeSpan.FromHours(6);
    private static readonly TimeSpan PlacesCacheTtl = TimeSpan.FromHours(24);
    private static readonly TimeSpan ParametersCacheTtl = TimeSpan.FromHours(24);
    private static readonly TimeSpan DetailCacheTtl = TimeSpan.FromHours(12);

    private static readonly Dictionary<string, (string ShortLabel, string Color)> CategoryStyleMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["megfelelo"] = ("Megfelelő", "#16875a"),
        ["kifogasolt"] = ("Enyhe eltérés", "#c78500"),
        ["eseti-elteres"] = ("Eseti eltérés", "#d95b16"),
        ["nem-ihato"] = ("Nem iható", "#c62828"),
    };

    private static readonly HashSet<string> MicroParameterIds = new(StringComparer.Ordinal)
    {
        "parameter-11935810f5af6fb2", // E. coli
        "parameter-4938253c8a2a00b6", // Enterococcusok
        "parameter-3a686e691b6edf79", // Coliform baktériumok
        "parameter-da7f58109e543e5a", // Clostridium perfringens
        "parameter-f7b385d9efc80139", // Pseudomonas aeruginosa
        "parameter-cca10f20216f08e7", // Telepszám 22°C
        "parameter-3784842004463c65", // Telepszám 37°C
        "parameter-0aff52e1a24a65a7", // Mikroszkópos biológiai paraméterek
        "parameter-fbb754b5a9199545", // Mikroszkópos biológiai vizsgálatok
    };

    private static readonly HashSet<string> ChemicalParameterIds = new(StringComparer.Ordinal)
    {
        "parameter-850b3afecedf9114", // 1,2-diklór-etán
        "parameter-691a429d5d8e6a21", // Antimon
        "parameter-1691211e17efae8a", // Arzén
        "parameter-eba1a8bda80ce54b", // Benzo(a)pirén
        "parameter-33aa30219444ecb6", // Benzol
        "parameter-84ca58a663707511", // Bromát
        "parameter-82976fde21da2b61", // Bór
        "parameter-a4e3e9fdfad9d06b", // Cianid
        "parameter-2f6ef90892b4700e", // Cisz-1,2-diklór-etilén
        "parameter-f4dfa5c9530df5cf", // Fluorid
        "parameter-c7ca2e57dffffb3e", // Higany
        "parameter-d024287b04613901", // Indikatív dózis
        "parameter-5a5fd647912e03ff", // Kadmium
        "parameter-0254e8a7ab152236", // Klorit
        "1",                          // Klorát
        "parameter-bd1897fee0d5146b", // Króm
        "parameter-545c8169559cad70", // Nikkel
        "parameter-d67e0670e3393e5b", // Nitrit
        "parameter-20c864634160c990", // Nitrit - vízmű kimenő
        "parameter-c31740a81506e18f", // Nitrát
        "parameter-0e6fe38778eaf545", // Policiklusos aromás szénhidrogének
        "parameter-25b316f731cc0715", // Radon
        "parameter-418e10b8b230ddbc", // Réz
        "parameter-91f0c66fd3fdb357", // Szelén
        "parameter-f6ec26679aa880af", // Tetraklór-etilén + Triklór etilén
        "parameter-6f58f17dd866af4f", // Trícium
        "parameter-aa1b2c6c02d48b2c", // Ólom
        "parameter-e456cc121042065f", // Összes indikatív dózis
        "parameter-e6a3c19031e81b06", // Összes peszticid
        "parameter-f6d6cfdb1660d837", // Összes trihalo-metán
    };

    private static readonly CultureInfo HungarianCulture = CultureInfo.GetCultureInfo("hu-HU");

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger<IvovizService> _logger;
    private readonly MemoryCache _cache = new(new MemoryCacheOptions { SizeLimit = 650 });
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _locks = new(StringComparer.Ordinal);

    private volatile IReadOnlyList<int>? _staleYears;
    private volatile IReadOnlyDictionary<string, ParameterCatalogEntry>? _staleParameters;
    private volatile IReadOnlyDictionary<string, PlaceCoord>? _stalePlaces;
    private readonly ConcurrentDictionary<int, IvovizSummaryResponse> _staleSummaries = new();

    public IvovizService(IHttpClientFactory httpClientFactory, ILogger<IvovizService> logger)
    {
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    public static bool IsValidId(string? id) =>
        !string.IsNullOrWhiteSpace(id) && id.Length <= 64 && SafeIdRegex().IsMatch(id);

    public async Task<IReadOnlyList<int>> GetAvailableYearsAsync(CancellationToken ct = default)
    {
        const string cacheKey = "years";
        if (_cache.TryGetValue<IReadOnlyList<int>>(cacheKey, out var cached) && cached is not null)
            return cached;

        var gate = _locks.GetOrAdd(cacheKey, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue<IReadOnlyList<int>>(cacheKey, out cached) && cached is not null)
                return cached;

            try
            {
                using var doc = await FetchJsonAsync("IvovizEvPublic?limit=100&sort=ev:desc", ct);
                var years = new List<int>();
                if (doc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var el in doc.RootElement.EnumerateArray())
                    {
                        if (TryGetInt(el, "ev", out var year))
                            years.Add(year);
                    }
                }

                years.Sort((a, b) => b.CompareTo(a));
                IReadOnlyList<int> result = years.Distinct().ToArray();
                if (result.Count == 0)
                    throw new InvalidOperationException("NNGYK returned no available years.");

                _staleYears = result;
                _cache.Set(cacheKey, result, new MemoryCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = YearsCacheTtl,
                    Size = 2,
                });
                return result;
            }
            catch (Exception ex) when (_staleYears is not null)
            {
                _logger.LogWarning(ex, "Failed to refresh NNGYK years; serving stale cache.");
                return _staleYears;
            }
        }
        finally
        {
            gate.Release();
        }
    }

    public async Task<IvovizSummaryResponse> GetSummaryAsync(int? requestedYear, CancellationToken ct = default)
    {
        var years = await GetAvailableYearsAsync(ct);
        var year = requestedYear.HasValue && years.Contains(requestedYear.Value)
            ? requestedYear.Value
            : years[0];

        var cacheKey = $"summary:{year}";
        if (_cache.TryGetValue<IvovizSummaryResponse>(cacheKey, out var cached) && cached is not null)
            return cached;

        var gate = _locks.GetOrAdd(cacheKey, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue<IvovizSummaryResponse>(cacheKey, out cached) && cached is not null)
                return cached;

            try
            {
                var filter = Uri.EscapeDataString($"{{\"ev\":{year}}}");
                var settlementsTask = FetchJsonAsync($"IvovizEvesAdatPublic?limit=5000&filter={filter}", ct);
                var categoriesTask = FetchJsonAsync($"IvovizEvKategoriaPublic?limit=50&filter={filter}", ct);
                var placesTask = GetPlaceCoordsAsync(ct);
                await Task.WhenAll(settlementsTask, categoriesTask, placesTask);

                using var settlementsDoc = settlementsTask.Result;
                using var categoriesDoc = categoriesTask.Result;
                var places = placesTask.Result;

                var settlements = new List<IvovizSettlementDto>(3500);
                var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

                if (settlementsDoc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var el in settlementsDoc.RootElement.EnumerateArray())
                    {
                        var id = GetStringProp(el, "id") ?? GetStringProp(el, "_id");
                        if (string.IsNullOrEmpty(id))
                            continue;

                        var (placeId, placeName) = ExtractPlace(el);
                        if (string.IsNullOrEmpty(placeName))
                            continue;

                        var resolvedPlaceId = placeId ?? id;
                        PlaceCoord? coord = null;
                        places.TryGetValue(resolvedPlaceId, out coord);

                        var categoryCode = ExtractStringOrValue(el, "kategoriaKod") ?? "unknown";
                        settlements.Add(new IvovizSettlementDto(
                            id,
                            resolvedPlaceId,
                            placeName,
                            categoryCode,
                            coord?.Lat,
                            coord?.Lng));
                        counts[categoryCode] = counts.GetValueOrDefault(categoryCode) + 1;
                    }
                }

                settlements.Sort((a, b) => string.Compare(a.Name, b.Name, HungarianCulture, CompareOptions.None));

                var categories = ParseCategories(categoriesDoc.RootElement, counts);
                var result = new IvovizSummaryResponse(year, years, categories, settlements);

                _staleSummaries[year] = result;
                _cache.Set(cacheKey, result, new MemoryCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = SummaryCacheTtl,
                    Size = 10,
                });
                return result;
            }
            catch (Exception ex) when (_staleSummaries.TryGetValue(year, out var stale))
            {
                _logger.LogWarning(ex, "Failed to refresh NNGYK summary for {Year}; serving stale cache.", year);
                return stale;
            }
        }
        finally
        {
            gate.Release();
        }
    }

    public async Task<IvovizDetailResponse?> GetDetailByIdAsync(string id, CancellationToken ct = default)
    {
        if (!IsValidId(id))
            return null;

        var cacheKey = $"detail:{id}";
        if (_cache.TryGetValue<IvovizDetailResponse>(cacheKey, out var cached) && cached is not null)
            return cached;

        var gate = _locks.GetOrAdd(cacheKey, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue<IvovizDetailResponse>(cacheKey, out cached) && cached is not null)
                return cached;

            var parametersTask = GetParametersCatalogAsync(ct);
            var placesTask = GetPlaceCoordsAsync(ct);
            using var detailDoc = await FetchJsonOrNullAsync($"IvovizEvesAdatReszletPublic/{Uri.EscapeDataString(id)}", ct);
            if (detailDoc is null || detailDoc.RootElement.ValueKind != JsonValueKind.Object)
                return null;

            await Task.WhenAll(parametersTask, placesTask);
            var parameters = parametersTask.Result;
            var places = placesTask.Result;
            var root = detailDoc.RootElement;

            var resolvedId = GetStringProp(root, "id") ?? GetStringProp(root, "_id") ?? id;
            var (placeId, placeName) = ExtractPlace(root);
            var resolvedPlaceId = placeId ?? resolvedId;
            places.TryGetValue(resolvedPlaceId, out var coord);

            var year = TryGetInt(root, "ev", out var parsedYear) ? parsedYear : 0;
            var categoryCode = ExtractStringOrValue(root, "kategoriaKod") ?? "unknown";

            string categoryLabel = categoryCode;
            string shortLabel = CategoryStyleMap.TryGetValue(categoryCode, out var style) ? style.ShortLabel : categoryCode;
            string color = CategoryStyleMap.TryGetValue(categoryCode, out var colorStyle) ? colorStyle.Color : "#6b7280";

            if (year > 0)
            {
                try
                {
                    var summary = await GetSummaryAsync(year, ct);
                    var cat = summary.Categories.FirstOrDefault(c => string.Equals(c.Code, categoryCode, StringComparison.OrdinalIgnoreCase));
                    if (cat is not null)
                    {
                        categoryLabel = cat.Label;
                        shortLabel = cat.ShortLabel;
                        color = cat.Color;
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "Could not resolve category metadata from summary for year {Year}", year);
                }
            }

            var results = new List<IvovizParameterResultDto>();
            if (root.TryGetProperty("eredmenyek", out var resultsEl) && resultsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in resultsEl.EnumerateArray())
                {
                    var (paramId, importName) = ExtractParameterRef(item);
                    ParameterCatalogEntry? catalogEntry = null;
                    if (!string.IsNullOrEmpty(paramId))
                        parameters.TryGetValue(paramId, out catalogEntry);

                    var displayName = catalogEntry?.Name ?? importName ?? paramId ?? "Ismeretlen paraméter";
                    var unit = string.IsNullOrWhiteSpace(catalogEntry?.Unit) || catalogEntry.Unit == "-"
                        ? null
                        : catalogEntry.Unit;
                    var description = catalogEntry?.Description;

                    var order = TryGetInt(item, "sorrend", out var ord) ? ord : 9999;
                    var samples = TryGetInt(item, "darabszam", out var smp) ? smp : 0;
                    int? violations = TryGetInt(item, "kifogasszam", out var vio) ? vio : null;
                    double? compliance = TryGetDouble(item, "megfelelosegiSzazalek", out var cmp) ? cmp : null;
                    double? medianNum = TryGetDouble(item, "median", out var medN) ? medN : null;
                    double? maxNum = TryGetDouble(item, "maximum", out var maxN) ? maxN : null;
                    var median = GetFormattedValue(item, "median");
                    var maximum = GetFormattedValue(item, "maximum");

                    var hasViolation = (violations.HasValue && violations.Value > 0)
                                       || (samples > 0 && compliance.HasValue && compliance.Value < 100.0);

                    results.Add(new IvovizParameterResultDto(
                        paramId ?? displayName,
                        displayName,
                        unit,
                        description,
                        ClassifyParameterGroup(paramId, displayName),
                        order,
                        samples,
                        violations,
                        compliance,
                        median,
                        maximum,
                        medianNum,
                        maxNum,
                        hasViolation));
                }
            }

            results.Sort((a, b) => a.Order.CompareTo(b.Order));

            var detail = new IvovizDetailResponse(
                resolvedId,
                resolvedPlaceId,
                placeName ?? "Ismeretlen település",
                year,
                coord?.Lat,
                coord?.Lng,
                categoryCode,
                categoryLabel,
                shortLabel,
                color,
                results);

            _cache.Set(cacheKey, detail, new MemoryCacheEntryOptions
            {
                AbsoluteExpirationRelativeToNow = DetailCacheTtl,
                SlidingExpiration = TimeSpan.FromHours(2),
                Size = 1,
            });

            return detail;
        }
        finally
        {
            gate.Release();
        }
    }

    public async Task<IvovizDetailResponse?> GetDetailByPlaceAsync(string placeId, int? year, CancellationToken ct = default)
    {
        if (!IsValidId(placeId))
            return null;

        var summary = await GetSummaryAsync(year, ct);
        var match = summary.Settlements.FirstOrDefault(s => string.Equals(s.PlaceId, placeId, StringComparison.OrdinalIgnoreCase));
        if (match is null)
            return null;

        return await GetDetailByIdAsync(match.Id, ct);
    }

    public async Task<IvovizHistoryResponse> GetPlaceHistoryAsync(string placeId, CancellationToken ct = default)
    {
        var years = await GetAvailableYearsAsync(ct);
        var tasks = years.Select(async y =>
        {
            try
            {
                var summary = await GetSummaryAsync(y, ct);
                var match = summary.Settlements.FirstOrDefault(s => string.Equals(s.PlaceId, placeId, StringComparison.OrdinalIgnoreCase));
                if (match is null)
                    return null;
                var cat = summary.Categories.FirstOrDefault(c => string.Equals(c.Code, match.CategoryCode, StringComparison.OrdinalIgnoreCase));
                var (shortLabel, color) = cat is not null
                    ? (cat.ShortLabel, cat.Color)
                    : CategoryStyleMap.TryGetValue(match.CategoryCode, out var style)
                        ? style
                        : (match.CategoryCode, "#6b7280");
                return new IvovizHistoryEntryDto(y, match.Id, match.CategoryCode, shortLabel, color);
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Skipping year {Year} in history for place {PlaceId}", y, placeId);
                return null;
            }
        });

        var entries = (await Task.WhenAll(tasks))
            .Where(e => e is not null)
            .Select(e => e!)
            .OrderBy(e => e.Year)
            .ToArray();

        return new IvovizHistoryResponse(placeId, entries);
    }

    private static string ClassifyParameterGroup(string? paramId, string name)
    {
        if (!string.IsNullOrEmpty(paramId))
        {
            if (MicroParameterIds.Contains(paramId)) return "micro";
            if (ChemicalParameterIds.Contains(paramId)) return "chemical";
        }

        var lower = name.ToLowerInvariant();
        if (lower.Contains("coli") || lower.Contains("baktér") || lower.Contains("enterococc")
            || lower.Contains("telepszám") || lower.Contains("clostridium") || lower.Contains("pseudomonas")
            || lower.Contains("mikroszkóp"))
            return "micro";

        return "indicator";
    }

    private async Task<IReadOnlyDictionary<string, PlaceCoord>> GetPlaceCoordsAsync(CancellationToken ct)
    {
        const string cacheKey = "places";
        if (_cache.TryGetValue<IReadOnlyDictionary<string, PlaceCoord>>(cacheKey, out var cached) && cached is not null)
            return cached;

        var gate = _locks.GetOrAdd(cacheKey, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue<IReadOnlyDictionary<string, PlaceCoord>>(cacheKey, out cached) && cached is not null)
                return cached;

            try
            {
                using var doc = await FetchJsonAsync("IvovizEllatasiHelyPublic?limit=5000", ct);
                var dict = new Dictionary<string, PlaceCoord>(3600, StringComparer.Ordinal);
                if (doc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var el in doc.RootElement.EnumerateArray())
                    {
                        var id = GetStringProp(el, "id") ?? GetStringProp(el, "_id");
                        if (string.IsNullOrEmpty(id))
                            continue;
                        if (TryGetDouble(el, "szelesseg", out var lat) && TryGetDouble(el, "hosszusag", out var lng))
                            dict[id] = new PlaceCoord(lat, lng);
                    }
                }

                _stalePlaces = dict;
                _cache.Set(cacheKey, dict, new MemoryCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = PlacesCacheTtl,
                    Size = 8,
                });
                return dict;
            }
            catch (Exception ex) when (_stalePlaces is not null)
            {
                _logger.LogWarning(ex, "Failed to refresh NNGYK places; serving stale cache.");
                return _stalePlaces;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to load NNGYK places; continuing without coordinates.");
                return new Dictionary<string, PlaceCoord>();
            }
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<IReadOnlyDictionary<string, ParameterCatalogEntry>> GetParametersCatalogAsync(CancellationToken ct)
    {
        const string cacheKey = "parameters";
        if (_cache.TryGetValue<IReadOnlyDictionary<string, ParameterCatalogEntry>>(cacheKey, out var cached) && cached is not null)
            return cached;

        var gate = _locks.GetOrAdd(cacheKey, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue<IReadOnlyDictionary<string, ParameterCatalogEntry>>(cacheKey, out cached) && cached is not null)
                return cached;

            try
            {
                using var doc = await FetchJsonAsync("IvovizParameterPublic?limit=500", ct);
                var dict = new Dictionary<string, ParameterCatalogEntry>(StringComparer.Ordinal);
                if (doc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var el in doc.RootElement.EnumerateArray())
                    {
                        var id = GetStringProp(el, "id") ?? GetStringProp(el, "_id");
                        var name = GetStringProp(el, "nev");
                        if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(name))
                            continue;

                        dict[id] = new ParameterCatalogEntry(
                            id,
                            name.Trim(),
                            GetStringProp(el, "mertekegyseg")?.Trim(),
                            GetStringProp(el, "leiras")?.Trim());
                    }
                }

                _staleParameters = dict;
                _cache.Set(cacheKey, dict, new MemoryCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = ParametersCacheTtl,
                    Size = 5,
                });
                return dict;
            }
            catch (Exception ex) when (_staleParameters is not null)
            {
                _logger.LogWarning(ex, "Failed to refresh NNGYK parameter catalog; serving stale cache.");
                return _staleParameters;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to load NNGYK parameter catalog; continuing without descriptions.");
                return new Dictionary<string, ParameterCatalogEntry>();
            }
        }
        finally
        {
            gate.Release();
        }
    }

    private static IReadOnlyList<IvovizCategoryDto> ParseCategories(JsonElement root, Dictionary<string, int> counts)
    {
        var list = new List<IvovizCategoryDto>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        if (root.ValueKind == JsonValueKind.Array)
        {
            foreach (var el in root.EnumerateArray())
            {
                var code = ExtractStringOrValue(el, "kategoriaKod");
                if (string.IsNullOrEmpty(code) || !seen.Add(code))
                    continue;

                var label = GetStringProp(el, "publikusLeiras") ?? code;
                var order = TryGetInt(el, "sorrend", out var ord) ? ord : 99;
                var upstreamColor = GetStringProp(el, "szin");

                var (shortLabel, color) = CategoryStyleMap.TryGetValue(code, out var style)
                    ? style
                    : (label, IsHexColor(upstreamColor) ? upstreamColor! : "#6b7280");

                list.Add(new IvovizCategoryDto(code, label, shortLabel, color, order, counts.GetValueOrDefault(code)));
            }
        }

        foreach (var (code, count) in counts)
        {
            if (seen.Contains(code))
                continue;
            var (shortLabel, color) = CategoryStyleMap.TryGetValue(code, out var style)
                ? style
                : (code, "#6b7280");
            list.Add(new IvovizCategoryDto(code, shortLabel, shortLabel, color, 99, count));
        }

        list.Sort((a, b) => a.Order.CompareTo(b.Order));
        return list;
    }

    private async Task<JsonDocument> FetchJsonAsync(string relativeUrl, CancellationToken ct)
    {
        var doc = await FetchJsonOrNullAsync(relativeUrl, ct);
        return doc ?? throw new HttpRequestException($"Upstream resource not found: {relativeUrl}");
    }

    private async Task<JsonDocument?> FetchJsonOrNullAsync(string relativeUrl, CancellationToken ct)
    {
        var client = _httpClientFactory.CreateClient("nngyk");
        using var response = await client.GetAsync(ApiBase + relativeUrl, ct);
        if (response.StatusCode == HttpStatusCode.NotFound)
            return null;
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        return await JsonDocument.ParseAsync(stream, cancellationToken: ct);
    }

    private static (string? PlaceId, string? PlaceName) ExtractPlace(JsonElement obj)
    {
        if (!obj.TryGetProperty("ellatasiHely", out var el))
            return (null, null);

        if (el.ValueKind == JsonValueKind.Object)
        {
            var id = GetStringProp(el, "value") ?? GetStringProp(el, "id");
            var name = GetStringProp(el, "nev") ?? GetStringProp(el, "label") ?? GetStringProp(el, "name");
            return (id, name?.Trim());
        }

        if (el.ValueKind == JsonValueKind.String)
            return (el.GetString(), el.GetString());

        return (null, null);
    }

    private static (string? ParamId, string? ImportName) ExtractParameterRef(JsonElement obj)
    {
        if (!obj.TryGetProperty("parameter", out var el))
            return (null, null);

        if (el.ValueKind == JsonValueKind.Object)
        {
            var id = GetStringProp(el, "value") ?? GetStringProp(el, "id");
            var name = GetStringProp(el, "importNev") ?? GetStringProp(el, "nev") ?? GetStringProp(el, "label");
            return (id, name?.Trim());
        }

        if (el.ValueKind == JsonValueKind.String)
            return (el.GetString(), el.GetString());

        return (null, null);
    }

    private static string? ExtractStringOrValue(JsonElement obj, string prop)
    {
        if (!obj.TryGetProperty(prop, out var el))
            return null;
        return el.ValueKind switch
        {
            JsonValueKind.String => el.GetString(),
            JsonValueKind.Number => el.GetRawText(),
            JsonValueKind.Object => GetStringProp(el, "value") ?? GetStringProp(el, "id"),
            _ => null,
        };
    }

    private static string? GetStringProp(JsonElement obj, string prop)
    {
        if (!obj.TryGetProperty(prop, out var el))
            return null;
        return el.ValueKind switch
        {
            JsonValueKind.String => el.GetString(),
            JsonValueKind.Number => el.GetRawText(),
            _ => null,
        };
    }

    private static bool TryGetInt(JsonElement obj, string prop, out int value)
    {
        value = 0;
        if (!obj.TryGetProperty(prop, out var el))
            return false;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out value))
            return true;
        if (el.ValueKind == JsonValueKind.String && int.TryParse(el.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out value))
            return true;
        return false;
    }

    private static bool TryGetDouble(JsonElement obj, string prop, out double value)
    {
        value = 0;
        if (!obj.TryGetProperty(prop, out var el))
            return false;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetDouble(out value))
            return true;
        if (el.ValueKind == JsonValueKind.String)
        {
            var raw = el.GetString()?.Trim().Replace(',', '.');
            if (double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out value))
                return true;
        }
        return false;
    }

    private static string? GetFormattedValue(JsonElement obj, string prop)
    {
        if (!obj.TryGetProperty(prop, out var el) || el.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return null;
        if (el.ValueKind == JsonValueKind.String)
        {
            var s = el.GetString()?.Trim();
            return string.IsNullOrEmpty(s) ? null : s;
        }
        if (el.ValueKind == JsonValueKind.Number && el.TryGetDouble(out var d))
            return d.ToString("0.####", HungarianCulture);
        return el.GetRawText();
    }

    private static bool IsHexColor(string? value) =>
        !string.IsNullOrEmpty(value) && HexColorRegex().IsMatch(value);

    public void Dispose()
    {
        _cache.Dispose();
        foreach (var gate in _locks.Values)
            gate.Dispose();
    }

    [GeneratedRegex("^[a-zA-Z0-9_-]+$")]
    private static partial Regex SafeIdRegex();

    [GeneratedRegex("^#[0-9a-fA-F]{3,8}$")]
    private static partial Regex HexColorRegex();
}
