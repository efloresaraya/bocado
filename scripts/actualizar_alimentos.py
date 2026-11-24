#!/usr/bin/env python3
"""
Genera data/alimentos-cl.json: productos vendidos en Chile con su información
nutricional, a partir de Open Food Facts (https://world.openfoodfacts.org).

Datos de Open Food Facts bajo licencia ODbL (https://opendatacommons.org/licenses/odbl/1-0/).
Se marcan las cadenas Jumbo, Santa Isabel, Líder y Unimarc cuando el producto
tiene esa tienda registrada, y los sellos "ALTO EN" de la Ley 20.606.

Uso:  python3 scripts/actualizar_alimentos.py
Sin dependencias externas. Usa la exportación CSV de la búsqueda (una sola descarga).
"""
import json
import os
import re
import sys
import time
import urllib.request

UA = "BocadoApp/1.0 (app personal de nutricion; https://github.com/efloresaraya/bocado)"
# Exportación CSV de la búsqueda "productos vendidos en Chile" (una sola descarga, ~15 MB).
EXPORT = ("https://world.openfoodfacts.org/cgi/search.pl?action=process&tagtype_0=countries"
          "&tag_contains_0=contains&tag_0=chile&download=on&format=csv")
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "alimentos-cl.json")
NS = "nutrition.input_sets."

STORES = [
    ("jumbo", re.compile(r"jumbo")),
    ("santa-isabel", re.compile(r"santa[\s-]?isabel")),
    ("lider", re.compile(r"l[ií]der|walmart")),
    ("unimarc", re.compile(r"unimarc")),
]

CATS = [  # (categoría Bocado, etiquetas de Open Food Facts)
    ("bebida", ["en:beverages", "en:waters", "en:sodas", "en:juices", "en:alcoholic-beverages", "en:coffees", "en:teas"]),
    ("lacteo", ["en:dairies", "en:milks", "en:yogurts", "en:cheeses", "en:fermented-milk-products"]),
    ("snack", ["en:snacks", "en:sweet-snacks", "en:salty-snacks", "en:biscuits", "en:chocolates", "en:confectioneries",
               "en:desserts", "en:ice-creams", "en:cakes", "en:candies"]),
    ("proteina", ["en:meats", "en:fishes", "en:seafood", "en:eggs", "en:poultries", "en:sausages", "en:hams", "en:canned-fishes"]),
    ("leguminosa", ["en:legumes", "en:pulses", "en:beans", "en:lentils", "en:chickpeas"]),
    ("grasa", ["en:fats", "en:vegetable-oils", "en:nuts", "en:seeds", "en:butters", "en:mayonnaises", "en:spreads"]),
    ("fruta", ["en:fruits", "en:dried-fruits", "en:fruit-based-foods"]),
    ("verdura", ["en:vegetables", "en:vegetable-based-foods"]),
    ("carbohidrato", ["en:breads", "en:cereals-and-potatoes", "en:breakfast-cereals", "en:pastas", "en:rices",
                      "en:flours", "en:cereals-and-their-products", "en:crackers"]),
    ("platillo", ["en:meals", "en:prepared-meals", "en:pizzas", "en:sandwiches", "en:soups"]),
]


def download():
    for attempt in range(5):
        try:
            req = urllib.request.Request(EXPORT, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=600) as r:
                text = r.read().decode("utf-8")
            if text.startswith("code\t"):
                return text
            raise ValueError("respuesta inesperada")
        except Exception as e:
            wait = 30 * (attempt + 1)
            print(f"  descarga: {e}; reintento en {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError("No se pudo descargar la exportación de Open Food Facts")


def num(v):
    try:
        return round(float(v), 1)
    except (TypeError, ValueError):
        return None


NAME_CATS = [  # respaldo por nombre cuando Open Food Facts no trae categoría
    ("bebida", r"\b(bebida|jugo|n[ée]ctar|agua|cerveza|vino|refresco|soda|gaseosa|energ[ée]tica|t[ée] |caf[ée]|kombucha|isot[óo]nica)"),
    ("lacteo", r"\b(leche|yogh?urt?|queso|quesillo|manjar|kefir|leche cultivada|postre l[áa]cteo)"),
    ("snack", r"\b(galleta|chocolate|alfajor|bomb[óo]n|caramelo|dulce|helado|queque|brownie|barra|snack|papas fritas|ramitas|chips|gomita|mermelada|turr[óo]n|wafer|oblea|cereal bar)"),
    ("proteina", r"\b(at[úu]n|pollo|carne|jam[óo]n|salchicha|vienesa|huevo|pescado|jurel|salm[óo]n|pavo|chorizo|longaniza|hamburguesa|sardina|tofu|prote[íi]na)"),
    ("grasa", r"\b(aceite|mantequilla|margarina|mayonesa|man[íi]|almendra|nuez|nueces|pistacho|semilla|ch[íi]a|palta)"),
    ("leguminosa", r"\b(poroto|lenteja|garbanzo|arveja|hummus|frijol)"),
    ("carbohidrato", r"\b(pan|arroz|fideo|spaghetti|tallar[íi]n|pasta|cereal|avena|harina|tortilla|granola|quinoa|cous|pur[ée]|papas? )"),
    ("fruta", r"\b(fruta|manzana|pl[áa]tano|durazno|pi[ñn]a|frutilla|ar[áa]ndano|pasas)"),
    ("verdura", r"\b(verdura|choclo|tomate|espinaca|zanahoria|br[óo]coli|ensalada|champi[ñn][óo]n|porotos verdes)"),
    ("platillo", r"\b(pizza|empanada|lasa[ñn]a|sopa|crema de|cazuela|charquic[áa]n|sandwich|s[áa]ndwich|wrap|sushi)"),
]


def category(tags, name=""):
    tags = set(tags or [])
    for cat, keys in CATS:
        if tags.intersection(keys):
            return cat
    n = " " + name.lower() + " "
    for cat, rx in NAME_CATS:
        if re.search(rx, n):
            return cat
    return "otro"


def is_liquid(p, cat):
    q = (p.get("quantity") or "") + " " + (p.get("serving_size") or "")
    return cat == "bebida" or bool(re.search(r"\d\s*(ml|cc|l|lt|litros?)\b", q, re.I))


def sellos(n, liquid):
    """Sellos ALTO EN (Ley 20.606, límites vigentes por 100 g / 100 ml)."""
    lim = {"kcal": 70, "na": 100, "az": 5, "sat": 3} if liquid else {"kcal": 275, "na": 400, "az": 10, "sat": 4}
    out = []
    if (n.get("k") or 0) > lim["kcal"]: out.append("calorias")
    if (n.get("az") or 0) > lim["az"]: out.append("azucares")
    if (n.get("sat") or 0) > lim["sat"]: out.append("grasas saturadas")
    if (n.get("na") or 0) > lim["na"]: out.append("sodio")
    return out


def nutrient(row, key):
    """Valor por 100 g/ml: etiqueta del envase; si no, por porción convertida; si no, estimación."""
    for base in ("packaging.as_sold.100g", "packaging.as_sold.100ml"):
        v = num(row.get(f"{NS}{base}.nutrients.{key}.value"))
        if v is not None:
            return v, row.get(f"{NS}{base}.nutrients.{key}.unit") or "", False
    per = num(row.get(f"{NS}packaging.as_sold.serving.per_quantity"))
    v = num(row.get(f"{NS}packaging.as_sold.serving.nutrients.{key}.value"))
    if v is not None and per:
        return v * 100 / per, row.get(f"{NS}packaging.as_sold.serving.nutrients.{key}.unit") or "", False
    v = num(row.get(f"{NS}estimate.as_sold.100g.nutrients.{key}.value"))
    if v is not None:
        return v, row.get(f"{NS}estimate.as_sold.100g.nutrients.{key}.unit") or "", True
    return None, "", False


def convert(p):
    kcal, _, est = nutrient(p, "energy-kcal")
    if kcal is None:
        kj, _, est = nutrient(p, "energy-kj")
        if kj is None:
            kj, _, est = nutrient(p, "energy")
        kcal = kj / 4.184 if kj is not None else None
    name = (p.get("product_name_es") or p.get("product_name_en") or p.get("generic_name_es") or "").strip()
    if not name or kcal is None or kcal < 0 or kcal > 950:
        return None
    store_text = (p.get("stores_tags") or "") + " " + (p.get("stores") or "")
    stores = [k for k, rx in STORES if rx.search(store_text.lower())]
    cat = category((p.get("categories_tags") or "").split(","), name)
    na, na_unit, _ = nutrient(p, "sodium")
    if na is not None:
        na = na if na_unit == "mg" else na * 1000  # a mg
    item = {
        "c": p.get("code"),
        "n": re.sub(r"\s+", " ", name)[:90],
        "b": (p.get("brands") or "").split(",")[0].strip()[:40],
        "q": (p.get("quantity") or "").strip()[:30],
        "k": round(kcal),
        "p": num(nutrient(p, "proteins")[0]),
        "h": num(nutrient(p, "carbohydrates")[0]),
        "g": num(nutrient(p, "fat")[0]),
        "az": num(nutrient(p, "sugars")[0]),
        "sat": num(nutrient(p, "saturated-fat")[0]),
        "na": round(na) if na is not None else None,
        "cat": cat,
    }
    per = num(p.get(f"{NS}packaging.as_sold.serving.per_quantity"))
    if per and 0 < per < 2000:
        item["por"] = per
        item["pt"] = (p.get("serving_size") or "").strip()[:30]
    unit = p.get(f"{NS}packaging.as_sold.serving.per_unit") or ""
    if unit == "ml" or is_liquid(p, cat) or num(p.get(f"{NS}packaging.as_sold.100ml.nutrients.energy-kcal.value")) is not None:
        item["liq"] = 1
    if est:
        item["est"] = 1
    # Los aceites vegetales y alimentos sin ingredientes agregados no llevan sellos; se omiten aceites.
    item["sel"] = [] if re.match(r"\s*aceite", item["n"], re.I) else sellos(item, bool(item.get("liq")))
    if stores:
        item["s"] = stores
    return {k: v for k, v in item.items() if v not in (None, "", [])}


def main():
    import csv
    import io
    csv.field_size_limit(10 ** 8)
    text = download()
    products = list(csv.DictReader(io.StringIO(text), delimiter="\t"))
    print(f"{len(products)} productos de Chile descargados", file=sys.stderr)

    seen, out = set(), []
    for p in products:
        it = convert(p)
        if it and it["c"] not in seen:
            seen.add(it["c"])
            out.append(it)
    out.sort(key=lambda x: x["n"].lower())
    by_store = {k: sum(1 for x in out if k in x.get("s", [])) for k, _ in STORES}
    data = {
        "fuente": "Open Food Facts (ODbL) — https://world.openfoodfacts.org",
        "licencia": "ODbL 1.0 — https://opendatacommons.org/licenses/odbl/1-0/",
        "generado": time.strftime("%Y-%m-%d"),
        "total": len(out),
        "por_tienda": by_store,
        "campos": {"c": "código de barras", "n": "nombre", "b": "marca", "q": "contenido", "k": "kcal/100 g o ml",
                   "p": "proteína g", "h": "carbohidratos g", "g": "grasa g", "az": "azúcares g", "sat": "grasa saturada g",
                   "na": "sodio mg", "cat": "categoría", "por": "porción g/ml", "pt": "texto porción", "liq": "líquido",
                   "sel": "sellos ALTO EN", "s": "tiendas", "est": "calorías estimadas (sin etiqueta)"},
        "productos": out,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Guardados {len(out)} productos · por tienda: {by_store}", file=sys.stderr)


if __name__ == "__main__":
    main()
