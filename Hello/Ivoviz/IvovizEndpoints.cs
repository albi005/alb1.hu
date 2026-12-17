using Microsoft.Net.Http.Headers;

namespace Hello.Ivoviz;

public static class IvovizEndpoints
{
    public static IServiceCollection AddIvoviz(this IServiceCollection services)
    {
        services.AddHttpClient("nngyk", client =>
        {
            client.Timeout = TimeSpan.FromSeconds(25);
            client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
            client.DefaultRequestHeaders.UserAgent.ParseAdd("alb1.hu/ivoviz (+https://alb1.hu/ivoviz)");
        });
        services.AddSingleton<IvovizService>();
        return services;
    }

    public static WebApplication MapIvovizEndpoints(this WebApplication app)
    {
        app.MapGet("/ivoviz", (IWebHostEnvironment env, HttpContext ctx) =>
        {
            ctx.Response.Headers[HeaderNames.CacheControl] = "no-cache";
            var path = Path.Combine(env.WebRootPath, "ivoviz", "index.html");
            return Results.File(path, "text/html; charset=utf-8");
        });

        var api = app.MapGroup("/api/ivoviz");

        api.MapGet("/summary", async (int? year, IvovizService service, HttpContext ctx, CancellationToken ct) =>
        {
            try
            {
                var summary = await service.GetSummaryAsync(year, ct);
                ctx.Response.Headers[HeaderNames.CacheControl] = "public, max-age=3600";
                return Results.Ok(summary);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.Problem(
                    title: "Nem sikerült betölteni az NNGYK ivóvízminőségi adatokat.",
                    detail: ex.Message,
                    statusCode: StatusCodes.Status502BadGateway);
            }
        });

        api.MapGet("/detail/{id}", async (string id, IvovizService service, HttpContext ctx, CancellationToken ct) =>
        {
            if (!IvovizService.IsValidId(id))
                return Results.BadRequest(new { error = "Érvénytelen azonosító." });

            try
            {
                var detail = await service.GetDetailByIdAsync(id, ct);
                if (detail is null)
                    return Results.NotFound(new { error = "A település adatai nem találhatók." });

                ctx.Response.Headers[HeaderNames.CacheControl] = "public, max-age=3600";
                return Results.Ok(detail);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.Problem(
                    title: "Nem sikerült betölteni a település részletes adatait.",
                    detail: ex.Message,
                    statusCode: StatusCodes.Status502BadGateway);
            }
        });

        api.MapGet("/place/{placeId}", async (string placeId, int? year, IvovizService service, HttpContext ctx, CancellationToken ct) =>
        {
            if (!IvovizService.IsValidId(placeId))
                return Results.BadRequest(new { error = "Érvénytelen település-azonosító." });

            try
            {
                var detail = await service.GetDetailByPlaceAsync(placeId, year, ct);
                if (detail is null)
                    return Results.NotFound(new { error = "Ehhez a településhez a kiválasztott évben nincs adat." });

                ctx.Response.Headers[HeaderNames.CacheControl] = "public, max-age=3600";
                return Results.Ok(detail);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.Problem(
                    title: "Nem sikerült betölteni a település részletes adatait.",
                    detail: ex.Message,
                    statusCode: StatusCodes.Status502BadGateway);
            }
        });

        api.MapGet("/history/{placeId}", async (string placeId, IvovizService service, HttpContext ctx, CancellationToken ct) =>
        {
            if (!IvovizService.IsValidId(placeId))
                return Results.BadRequest(new { error = "Érvénytelen település-azonosító." });

            try
            {
                var history = await service.GetPlaceHistoryAsync(placeId, ct);
                ctx.Response.Headers[HeaderNames.CacheControl] = "public, max-age=3600";
                return Results.Ok(history);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Results.Problem(
                    title: "Nem sikerült betölteni a település történetét.",
                    detail: ex.Message,
                    statusCode: StatusCodes.Status502BadGateway);
            }
        });

        return app;
    }
}
