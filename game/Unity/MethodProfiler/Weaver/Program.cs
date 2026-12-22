using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

const string ExcludeFlag = "--exclude=";
if (args.Length is not (3 or 4) || args[2] is not ("standard" or "deep")
    || (args.Length == 4 && !args[3].StartsWith(ExcludeFlag)))
    throw new ArgumentException("Weaver <staged simulation> <manifest.json> standard|deep [--exclude=PATH]");
var root = Path.GetFullPath(args[0]);
var manifest = Path.GetFullPath(args[1]);
CheckStaged(root);
CheckStaged(manifest);
if (File.Exists(manifest) || Path.GetExtension(manifest) != ".json")
    throw new InvalidOperationException("Use a fresh manifest.json");
// Probe budget: signatures from an earlier capture to leave unprobed.
var excluded = new Dictionary<string,(double Calls,double Mean)>();
string? excludePath = null, excludeSource = null;
JsonElement excludeRule = default;
if (args.Length == 4)
{
    excludePath = Path.GetFullPath(args[3][ExcludeFlag.Length..]);
    using var list = JsonDocument.Parse(File.ReadAllText(excludePath));
    excludeSource = list.RootElement.GetProperty("source").GetString();
    excludeRule = list.RootElement.GetProperty("rule").Clone();
    foreach (var m in list.RootElement.GetProperty("methods").EnumerateArray())
        excluded[m.GetProperty("key").GetString()!] =
            (m.GetProperty("calls_per_week").GetDouble(), m.GetProperty("mean_ns").GetDouble());
}
var budgetPath = Path.ChangeExtension(manifest, ".budget.json");
if (excludePath != null && File.Exists(budgetPath))
    throw new InvalidOperationException("Use a fresh manifest.json");
var found = new HashSet<string>();
int matched = 0;
var options = new CSharpParseOptions(preprocessorSymbols:
    Environment.GetEnvironmentVariable("LEDGER_WEAVER_DOTNET") == "1"
        ? new[] { "LEDGER_PARITY" } : new[] { "UNITY_5_3_OR_NEWER" });
var rows = new List<object>();
var keys = new HashSet<string>();
var outputs = new Dictionary<string,string>();
int nextId = 0;
foreach (var path in StagedSources(root).Order(StringComparer.Ordinal))
{
    var file = Path.GetRelativePath(root,path).Replace('\\','/');
    var text = SourceText.From(File.ReadAllText(path));
    if (text.ToString().Contains("global::LedgerProfiling.Probe.Enter("))
        throw new InvalidOperationException("Already instrumented " + file);
    var tree = CSharpSyntaxTree.ParseText(text, options, path);
    Check(tree);
    var edits = new List<TextChange>();
    var names = new Dictionary<SyntaxNode,string>();
    var ordinals = new Dictionary<string,int>();
    foreach (var node in tree.GetRoot().DescendantNodes().Where(IsCallable))
    {
        var (body, arrow, returnsVoid, signature) = Describe(node);
        var owner = node.Ancestors().FirstOrDefault(IsCallable);
        string prefix = owner != null ? names[owner] : string.Join(".", node.Ancestors().Reverse()
            .Select(a => a switch {
                BaseNamespaceDeclarationSyntax ns => Compact(ns.Name),
                TypeDeclarationSyntax type => type.Identifier.Text + Compact(type.TypeParameterList),
                _ => null }).OfType<string>());
        var key = prefix + "." + signature;
        if (node is AnonymousFunctionExpressionSyntax or LocalFunctionStatementSyntax)
        {
            int ordinal = ordinals.GetValueOrDefault(key) + 1;
            ordinals[key] = ordinal;
            if (ordinal > 1 || node is AnonymousFunctionExpressionSyntax) key += "#" + ordinal;
        }
        names[node] = key;
        int line = node.GetLocation().GetLineSpan().StartLinePosition.Line + 1;
        var attrs = node.ChildNodes().OfType<AttributeListSyntax>().SelectMany(a => a.Attributes);
        if (node is AccessorDeclarationSyntax)
            attrs = attrs.Concat(node.Parent!.Parent!.ChildNodes().OfType<AttributeListSyntax>().SelectMany(a => a.Attributes));
        var flags = attrs.Where(a => AttributeName(a) is "Profile" or "NoProfile").ToArray();
        if (flags.Length > 1) throw new InvalidOperationException($"Conflicting attributes {file}:{line}");
        var flag = flags.SingleOrDefault();
        bool deepOnly = ReadDeepOnly(flag, file, line);
        bool deep = args[2] == "deep";
        bool parallel = node is AnonymousFunctionExpressionSyntax &&
            node.Parent?.Parent?.Parent is InvocationExpressionSyntax call &&
            Compact(call.Expression).Contains("Parallel.");
        var content = (SyntaxNode?)body ?? arrow;
        bool tiny = content != null && (body == null || body.Statements.Count <= 2) &&
            content.DescendantTokens().Take(25).Count() < 25 &&
            !content.DescendantNodesAndSelf().Any(n => n is ForStatementSyntax or CommonForEachStatementSyntax
                or WhileStatementSyntax or DoStatementSyntax or IfStatementSyntax or SwitchStatementSyntax
                or SwitchExpressionSyntax or ConditionalExpressionSyntax or YieldStatementSyntax
                or TryStatementSyntax or LockStatementSyntax or AnonymousFunctionExpressionSyntax
                or InvocationExpressionSyntax or BaseObjectCreationExpressionSyntax or AwaitExpressionSyntax);
        bool getter = node is AccessorDeclarationSyntax or BasePropertyDeclarationSyntax;
        bool asyncMethod = node.ChildTokens().Any(t => t.IsKind(SyntaxKind.AsyncKeyword));
        if (flag != null && AttributeName(flag) == "Profile" &&
            (content == null || asyncMethod || (node is AnonymousFunctionExpressionSyntax && !parallel)))
            throw new InvalidOperationException($"Unsupported forced probe {file}:{line}");
        string reason = content == null ? "bodyless" :
            flag != null && AttributeName(flag) == "NoProfile" ? "excluded" :
            asyncMethod ? "async" :
            flag != null ? (deepOnly && !deep ? "deep-only" : "forced") :
            parallel ? "parallel" :
            node is AnonymousFunctionExpressionSyntax ? "delegate" :
            getter && tiny ? "trivial" :
            tiny && !deep ? "small" : "automatic";
        bool included = reason is "forced" or "parallel" or "automatic";
        bool listed = excluded.TryGetValue(key, out var cost);
        if (listed) found.Add(key);
        // An explicit [Profile] wins over the budget.
        bool budgeted = listed && included && reason != "forced";
        if ((included || budgeted) && !keys.Add(key))
            throw new InvalidOperationException($"Duplicate {key} at {file}:{line}");
        if (budgeted)
        {
            matched++;
            rows.Add(new { id = -1,key,file,line,reason = "budget",included = false,
                budget = new { calls_per_week = cost.Calls, mean_ns = cost.Mean, source = excludeSource } });
            continue;
        }
        int id = included ? nextId++ : -1;
        rows.Add(new { id,key,file,line,reason,included });
        if (!included) continue;
        string scope = "__ledgerScope" + id;
        string enter = $"using(var {scope}=global::LedgerProfiling.Probe.Enter({id}))";
        if (body != null)
        {
            edits.Add(new TextChange(new TextSpan(body.OpenBraceToken.Span.End,0),enter + "{"));
            edits.Add(new TextChange(new TextSpan(body.CloseBraceToken.SpanStart,0),"}"));
            foreach (var y in body.DescendantNodes(n => !IsCallable(n)).OfType<YieldStatementSyntax>())
            {
                if (y.Expression == null) continue;
                var type = node.ChildNodes().OfType<TypeSyntax>().FirstOrDefault();
                var element = type?.DescendantNodesAndSelf().OfType<GenericNameSyntax>()
                    .FirstOrDefault()?.TypeArgumentList.Arguments.First().ToString() ?? "object";
                edits.Add(new TextChange(y.Span,
                    $"{{{element} {scope}Value={y.Expression};{scope}.Pause();try{{yield return {scope}Value;}}finally{{{scope}.Resume();}}}}"));
            }
        }
        else
        {
            bool lambda = node is AnonymousFunctionExpressionSyntax;
            var span = lambda ? arrow!.Span : TextSpan.FromBounds(arrow!.Parent!.SpanStart,node.GetLastToken().Span.End);
            string ret = returnsVoid || arrow is ThrowExpressionSyntax ? "" : "return ";
            string block = "{" + enter + "{" + ret + arrow + ";}}";
            edits.Add(new TextChange(span, getter && node is not AccessorDeclarationSyntax ? "{get" + block + "}" : block));
        }
    }
    if (edits.Count == 0) continue;
    var result = text.WithChanges(edits.OrderBy(e => e.Span.Start));
    Check(CSharpSyntaxTree.ParseText(result,options,path));
    outputs.Add(path,result.ToString());
}
if (nextId == 0) throw new InvalidOperationException("No methods selected");
foreach (var pair in outputs) File.WriteAllText(pair.Key,pair.Value);
File.WriteAllText(manifest, JsonSerializer.Serialize(rows));
if (excludePath != null)
{
    File.WriteAllText(budgetPath, JsonSerializer.Serialize(new { list = excludePath, rule = excludeRule, matched,
        unmatched = excluded.Keys.Where(k => !found.Contains(k)).Order(StringComparer.Ordinal).ToArray() }));
    Console.WriteLine($"{matched} methods left unprobed by budget, {excluded.Count - found.Count} unknown keys");
}
Console.WriteLine($"{nextId} probes in {outputs.Count} files");

static void Check(SyntaxTree tree)
{
    foreach (var d in tree.GetDiagnostics())
        if (d.Severity == DiagnosticSeverity.Error) throw new InvalidOperationException(d.ToString());
}
static string Compact(SyntaxNode? n) => n == null ? "" : string.Concat(n.DescendantTokens().Select(t => t.Text));
static string AttributeName(AttributeSyntax a) => Compact(a.Name).Split('.').Last().Replace("Attribute","");
static bool IsCallable(SyntaxNode n) => n is BaseMethodDeclarationSyntax or LocalFunctionStatementSyntax
    or AccessorDeclarationSyntax or AnonymousFunctionExpressionSyntax
    or PropertyDeclarationSyntax { ExpressionBody: not null } or IndexerDeclarationSyntax { ExpressionBody: not null };
static string Params(BaseParameterListSyntax p) => "(" + string.Join(",",p.Parameters.Select(x =>
    x.Modifiers.ToString() + Compact(x.Type))) + ")";
static (BlockSyntax?,ExpressionSyntax?,bool,string) Describe(SyntaxNode node) => node switch
{
    BaseMethodDeclarationSyntax m => (m.Body,m.ExpressionBody?.Expression,
        m is ConstructorDeclarationSyntax or DestructorDeclarationSyntax || m is MethodDeclarationSyntax { ReturnType: PredefinedTypeSyntax t } && t.Keyword.IsKind(SyntaxKind.VoidKeyword),
        (m switch {
            MethodDeclarationSyntax f => Compact(f.ExplicitInterfaceSpecifier)+f.Identifier.Text+Compact(f.TypeParameterList),
            ConstructorDeclarationSyntax c => c.Modifiers.Any(SyntaxKind.StaticKeyword) ? ".cctor" : ".ctor",
            DestructorDeclarationSyntax => "Finalize",
            OperatorDeclarationSyntax op => "operator"+op.OperatorToken.Text,
            ConversionOperatorDeclarationSyntax cv => "operator"+Compact(cv.Type),
            _ => throw new InvalidOperationException() }) + Params(m.ParameterList)),
    LocalFunctionStatementSyntax l => (l.Body,l.ExpressionBody?.Expression,Compact(l.ReturnType)=="void",
        l.Identifier.Text+Compact(l.TypeParameterList)+Params(l.ParameterList)),
    AnonymousFunctionExpressionSyntax a => (a.Block,a.ExpressionBody,true,"lambda"),
    AccessorDeclarationSyntax a => (a.Body,a.ExpressionBody?.Expression,a.Keyword.Text!="get",
        PropertyName(a.Parent!.Parent!)+"."+a.Keyword.Text),
    PropertyDeclarationSyntax p => (null,p.ExpressionBody!.Expression,false,PropertyName(p)+".get"),
    IndexerDeclarationSyntax i => (null,i.ExpressionBody!.Expression,false,PropertyName(i)+".get"),
    _ => throw new InvalidOperationException()
};
static string PropertyName(SyntaxNode n) => n switch {
    PropertyDeclarationSyntax p => Compact(p.ExplicitInterfaceSpecifier)+p.Identifier.Text,
    IndexerDeclarationSyntax i => Compact(i.ExplicitInterfaceSpecifier)+"this"+Params(i.ParameterList),
    EventDeclarationSyntax e => Compact(e.ExplicitInterfaceSpecifier)+e.Identifier.Text,
    _ => throw new InvalidOperationException()
};

// The stage driver copies into TEMP. Reject links before traversing them.
static void CheckStaged(string path)
{
    var temp = Path.TrimEndingDirectorySeparator(Path.GetFullPath(Path.GetTempPath()));
    var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
    if (!path.StartsWith(temp + Path.DirectorySeparatorChar, comparison))
        throw new InvalidOperationException("Only staged copies under TEMP are supported");
    for (string? p = path; p != null && !p.Equals(temp, comparison); p = Path.GetDirectoryName(p))
    {
        if (new FileInfo(p).LinkTarget != null || Directory.Exists(Path.Combine(p, ".git"))
            || File.Exists(Path.Combine(p, ".git")))
            throw new InvalidOperationException($"Not a disposable stage: {p}");
    }
}
static IEnumerable<string> StagedSources(string root)
{
    foreach (var entry in new DirectoryInfo(root).EnumerateFileSystemInfos())
    {
        if (entry.Attributes.HasFlag(FileAttributes.ReparsePoint) || entry.Name == ".git")
            throw new InvalidOperationException($"Not a disposable stage: {entry.FullName}");
        if (entry is DirectoryInfo)
        {
            foreach (var item in StagedSources(entry.FullName)) yield return item;
        }
        else if (entry.Extension == ".cs" && entry.Name is not ("LedgerProfiling.cs" or "SpeedTrace.cs"))
            yield return entry.FullName;
    }
}
static bool ReadDeepOnly(AttributeSyntax? flag, string file, int line)
{
    if (flag?.ArgumentList == null || flag.ArgumentList.Arguments.Count == 0) return false;
    if (AttributeName(flag) == "Profile" && flag.ArgumentList.Arguments.Count == 1)
    {
        var arg = flag.ArgumentList.Arguments[0];
        if (Compact(arg.NameEquals) is "" or "DeepOnly=" && Compact(arg.NameColon) is "" or "deepOnly:")
        {
            if (arg.Expression.IsKind(SyntaxKind.TrueLiteralExpression)) return true;
            if (arg.Expression.IsKind(SyntaxKind.FalseLiteralExpression)) return false;
        }
    }
    throw new InvalidOperationException($"Unsupported profile arguments {file}:{line}");
}
