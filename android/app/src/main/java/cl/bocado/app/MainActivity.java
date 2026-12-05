package cl.bocado.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.IntentSender;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Bocado para Android: muestra la web de Bocado (incluida en el APK) sin barra de dirección.
 * La app se sirve a sí misma como http://localhost:5173 sin abrir ningún servidor: intercepta
 * esas direcciones y responde con los archivos del APK. Así el chat puede hablar con ChatGPT,
 * que solo acepta páginas abiertas desde ese origen.
 */
public class MainActivity extends Activity {
    private static final String HOST = "localhost";
    private static final int PORT = 5173;
    private static final String START = "http://localhost:5173/";
    private static final int REQ_FILE = 1;
    private static final int REQ_SAVE = 2;
    private static final int REQ_GOOGLE = 3;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingSave;
    private Uri cameraUri; // dónde la cámara deja la foto
    private File cameraFile;
    private String pendingGoogle; // "state" del pedido a Google en curso

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serve(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (isLocal(u)) return false;
                openExternal(u); // ChatGPT, Google, enlaces: en el navegador del teléfono
                return true;
            }
        });

        if (Build.VERSION.SDK_INT >= 24) {
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest req) {
                    return serve(req.getUrl());
                }
            });
        }

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                boolean image = false;
                for (String t : params.getAcceptTypes()) if (t != null && t.startsWith("image")) image = true;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType(image ? "image/*" : "*/*");
                Intent camera = image ? cameraIntent() : null;
                Intent go;
                if (camera != null && params.isCaptureEnabled()) {
                    go = camera; // foto de la comida: directo a la cámara
                } else {
                    go = Intent.createChooser(pick, image ? "Foto de la comida" : "Elegir archivo");
                    if (camera != null) go.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Parcelable[]{camera});
                }
                try {
                    startActivityForResult(go, REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    try {
                        startActivityForResult(Intent.createChooser(pick, "Elegir archivo"), REQ_FILE); // sin app de cámara
                    } catch (ActivityNotFoundException e2) {
                        fileCallback = null;
                        return false;
                    }
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "BocadoAndroid");

        if (saved != null) pendingGoogle = saved.getString("pendingGoogle");
        if (saved != null && saved.getString("cameraFile") != null) {
            cameraFile = new File(saved.getString("cameraFile"));
            cameraUri = saved.getParcelable("cameraUri");
        }
        if (saved != null) web.restoreState(saved);
        else web.loadUrl(START);
    }

    /** Intent para sacar una foto con la app de cámara del teléfono (no pide permiso de cámara a Bocado). */
    private Intent cameraIntent() {
        try {
            File dir = new File(getCacheDir(), "fotos");
            if (!dir.exists()) dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete(); // borra fotos anteriores
            cameraFile = new File(dir, "comida-" + System.currentTimeMillis() + ".jpg");
            cameraUri = FileProvider.getUriForFile(this, "cl.bocado.app.fotos", cameraFile);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return i;
        } catch (Exception e) {
            cameraUri = null;
            cameraFile = null;
            return null;
        }
    }

    private static boolean isLocal(Uri u) {
        return u != null && "http".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPort() == PORT;
    }

    private WebResourceResponse serve(Uri u) {
        if (!isLocal(u)) return null; // todo lo demás (ChatGPT, Google, Open Food Facts) va a internet normal
        String path = u.getPath();
        if (path == null || path.isEmpty() || path.endsWith("/")) path = (path == null ? "/" : path) + "index.html";
        if (path.contains("..")) return notFound();
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        try {
            InputStream in = getAssets().open("web" + path);
            return new WebResourceResponse(mime(path), mime(path).startsWith("image/") ? null : "utf-8", 200, "OK", headers, in);
        } catch (Exception e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(),
                new java.io.ByteArrayInputStream("No encontrado".getBytes(StandardCharsets.UTF_8)));
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    private void openExternal(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No hay un navegador para abrir el enlace", Toast.LENGTH_LONG).show();
        }
    }

    /**
     * Pide a Google un token para Drive/Calendar con el inicio de sesión de Android (mismo proyecto
     * de Google que la web, así se usa el mismo respaldo en Drive). interactive=false: solo renueva
     * el token si ya se había dado permiso, sin mostrar nada.
     */
    private void googleAuth(String scopes, String state, boolean interactive) {
        List<Scope> list = new ArrayList<>();
        for (String sc : scopes.split(" ")) if (!sc.isEmpty()) list.add(new Scope(sc));
        AuthorizationRequest req = AuthorizationRequest.builder().setRequestedScopes(list).build();
        Identity.getAuthorizationClient(this).authorize(req)
                .addOnSuccessListener(res -> {
                    if (!res.hasResolution()) { googleDone(state, res, null, 0); return; }
                    if (!interactive || res.getPendingIntent() == null) { googleDone(state, null, "need_consent", 0); return; }
                    pendingGoogle = state;
                    try {
                        startIntentSenderForResult(res.getPendingIntent().getIntentSender(), REQ_GOOGLE, null, 0, 0, 0);
                    } catch (IntentSender.SendIntentException e) {
                        pendingGoogle = null;
                        googleDone(state, null, String.valueOf(e.getMessage()), 0);
                    }
                })
                .addOnFailureListener(e -> googleDone(state, null, String.valueOf(e.getMessage()),
                        e instanceof ApiException ? ((ApiException) e).getStatusCode() : 0));
    }

    /** Entrega la respuesta a la web: window.__bocadoGoogle({state, token, scopes, error, code}). */
    private void googleDone(String state, AuthorizationResult res, String error, int code) {
        try {
            JSONObject o = new JSONObject();
            o.put("state", state);
            if (res != null && res.getAccessToken() != null) {
                o.put("token", res.getAccessToken());
                o.put("scopes", new JSONArray(res.getGrantedScopes()));
            } else {
                o.put("error", error == null ? "sin_token" : error);
                o.put("code", code);
            }
            web.evaluateJavascript("window.__bocadoGoogle&&window.__bocadoGoogle(" + o + ")", null);
        } catch (Exception ignored) {
        }
    }

    /** Puente para guardar archivos (respaldo, plan, recordatorios .ics) desde la web. */
    private class Bridge {
        @JavascriptInterface
        public void googleAuth(String scopes, String state, boolean interactive) {
            runOnUiThread(() -> MainActivity.this.googleAuth(scopes, state, interactive));
        }

        @JavascriptInterface
        public void saveFile(String name, String text, String type) {
            runOnUiThread(() -> {
                pendingSave = text;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(type == null || type.isEmpty() ? "application/octet-stream" : type);
                i.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (ActivityNotFoundException e) {
                    pendingSave = null;
                    Toast.makeText(MainActivity.this, "No se pudo guardar el archivo", Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FILE && fileCallback != null) {
            Uri u = (res == RESULT_OK && data != null) ? data.getData() : null;
            // La cámara no devuelve nada en "data": la foto quedó en cameraFile.
            if (u == null && res == RESULT_OK && cameraFile != null && cameraFile.length() > 0) u = cameraUri;
            fileCallback.onReceiveValue(u == null ? null : new Uri[]{u});
            fileCallback = null;
        } else if (req == REQ_GOOGLE) {
            String state = pendingGoogle;
            pendingGoogle = null;
            if (state == null) return;
            if (res != RESULT_OK) { googleDone(state, null, "access_denied", 16); return; }
            try {
                googleDone(state, Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(data), null, 0);
            } catch (ApiException e) {
                googleDone(state, null, String.valueOf(e.getMessage()), e.getStatusCode());
            }
        } else if (req == REQ_SAVE) {
            String text = pendingSave;
            pendingSave = null;
            if (res != RESULT_OK || data == null || data.getData() == null || text == null) return;
            try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
                Toast.makeText(this, "Archivo guardado", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "No se pudo guardar: " + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        // Atrás cierra el chat o la hoja abierta; si no hay nada abierto, sale de la app.
        web.evaluateJavascript(
                "(function(){var c=document.getElementById('chat');if(c&&c.classList.contains('open')){var b=c.querySelector('[data-chat=close]');if(b){b.click();return 1}}"
                        + "var s=document.getElementById('sheet');if(s&&s.classList.contains('open')){s.click();return 1}return 0})()",
                r -> { if (!"1".equals(r)) MainActivity.super.onBackPressed(); });
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
        if (pendingGoogle != null) out.putString("pendingGoogle", pendingGoogle);
        if (cameraFile != null) { out.putString("cameraFile", cameraFile.getPath()); out.putParcelable("cameraUri", cameraUri); }
    }
}
