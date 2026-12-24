package com.flahmusic.folders;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// folders you pick with android's own picker. the permission is kept between starts, files get read where they are
@CapacitorPlugin(name = "Folders")
public class FoldersPlugin extends Plugin {

    private final ExecutorService back = Executors.newSingleThreadExecutor();

    private ContentResolver files() {
        return getContext().getContentResolver();
    }

    @PluginMethod
    public void pick(PluginCall call) {
        Intent ask = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        ask.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, ask, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri tree = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (tree == null) {
            call.reject("cancelled");
            return;
        }
        files().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        String name = null;
        Uri doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        try (Cursor c = files().query(doc, new String[] { Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {}
        JSObject out = new JSObject();
        out.put("id", tree.toString());
        out.put("name", name == null ? "folder" : name);
        call.resolve(out);
    }

    // addresses stay the same here, nothing to reopen (an iphone's don't)
    @PluginMethod
    public void open(PluginCall call) {
        JSObject out = new JSObject();
        out.put("bases", new JSObject());
        call.resolve(out);
    }

    @PluginMethod
    public void forget(PluginCall call) {
        try {
            files().releasePersistableUriPermission(Uri.parse(call.getString("id", "")), Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        Uri tree = Uri.parse(call.getString("id", ""));
        back.execute(() -> {
            try {
                JSArray out = new JSArray();
                ArrayDeque<String[]> todo = new ArrayDeque<>(); // { document id, path inside the folder }
                todo.add(new String[] { DocumentsContract.getTreeDocumentId(tree), "" });
                String[] want = {
                    Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
                    Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED
                };
                while (!todo.isEmpty()) {
                    String[] dir = todo.remove();
                    Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, dir[0]);
                    try (Cursor c = files().query(kids, want, null, null, null)) {
                        while (c != null && c.moveToNext()) {
                            String name = c.getString(1);
                            if (name == null || name.startsWith(".")) continue;
                            if (Document.MIME_TYPE_DIR.equals(c.getString(2))) {
                                todo.add(new String[] { c.getString(0), dir[1] + name + "/" });
                                continue;
                            }
                            JSObject f = new JSObject();
                            f.put("path", dir[1] + name);
                            f.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)).toString());
                            f.put("size", c.getLong(3));
                            f.put("mtime", c.getLong(4));
                            out.put(f);
                        }
                    }
                }
                JSObject res = new JSObject();
                res.put("files", out);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("can't open that folder any more. add it again");
            }
        });
    }

    // stretched loops on their way out: only the last share's files are kept
    private File shareDir() {
        return new File(getContext().getCacheDir(), "share");
    }

    @PluginMethod
    public void tidy(PluginCall call) {
        File[] old = shareDir().listFiles();
        if (old != null) for (File f : old) f.delete();
        call.resolve();
    }

    @PluginMethod
    public void write(PluginCall call) {
        try {
            shareDir().mkdirs();
            File f = new File(shareDir(), new File(call.getString("name", "loop.wav")).getName());
            try (FileOutputStream o = new FileOutputStream(f)) {
                o.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            JSObject out = new JSObject();
            out.put("uri", FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f).toString());
            call.resolve(out);
        } catch (Exception e) {
            call.reject("couldn't write it: " + e.getMessage());
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        try {
            ArrayList<Uri> uris = new ArrayList<>();
            for (Object u : call.getArray("uris", new JSArray()).toList()) uris.add(Uri.parse((String) u));
            if (uris.isEmpty()) {
                call.reject("nothing to share");
                return;
            }
            Intent go = new Intent(uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
            go.setType("audio/*");
            if (uris.size() == 1) go.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else go.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            ClipData clip = ClipData.newRawUri("", uris.get(0));
            for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
            go.setClipData(clip);
            go.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(go, null));
            call.resolve();
        } catch (Exception e) {
            call.reject("couldn't share it: " + e.getMessage());
        }
    }
}
