package cn.colorlens.field;

import android.content.Context;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;

import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.time.Instant;

import java.util.Locale;
import java.util.UUID;

/** Private mobile lab store. All transactions on the working copy are serialized. */
final class LabStore {
    private static final long APP_ID=1129074244;
    private final File file;
    private final JSONArray migrations;
    private SQLiteDatabase db;
    private boolean closing;
    // Older Android distributions may omit SQLite JSON1. Keep the same identity check in Java.
    private boolean hasJson;
    private void verifyLot(String sql,Object[] args)throws Exception {
        if(hasJson||!sql.startsWith("UPDATE inventory_lots SET "))return;
        String previous=DatabaseUtils.stringForQuery(db,"SELECT metadata FROM inventory_lots WHERE id=? AND scope=?",new String[]{(String)args[6],(String)args[7]});
        JSONObject before=new JSONObject(previous),after=new JSONObject((String)args[2]);
        for(String key:new String[]{"manufacturer","catalogue","lot"}){
            if(!before.getString(key).equals(after.getString(key)))throw new IllegalArgumentException("INVENTORY_SCOPE");
        }
    }

    LabStore(Context context) throws Exception {
        file=new File(context.getFilesDir(),"research.sqlite");
        try(InputStream in=context.getAssets().open("schema.json");ByteArrayOutputStream out=new ByteArrayOutputStream()){
            copy(in,out);
            migrations=new JSONArray(out.toString("UTF-8"));
        }
        open();
    }
    static void copy(InputStream in,OutputStream out)throws IOException{
        byte[] bytes=new byte[65536];
        for(int size;(size=in.read(bytes))!=-1;)out.write(bytes,0,size);
        out.flush();
    }
    private void open() throws Exception {
        db=SQLiteDatabase.openDatabase(file.getPath(),null,SQLiteDatabase.OPEN_READWRITE|SQLiteDatabase.CREATE_IF_NECESSARY|SQLiteDatabase.NO_LOCALIZED_COLLATORS,corrupt->{throw new IllegalStateException("实验库损坏，请从备份恢复");});
        db.disableWriteAheadLogging();
        DatabaseUtils.stringForQuery(db,"PRAGMA journal_mode=DELETE",null);
        db.setForeignKeyConstraintsEnabled(true);
        try{hasJson=DatabaseUtils.longForQuery(db,"SELECT json_valid('{}')",null)==1;}
        catch(android.database.sqlite.SQLiteException missing){hasJson=false;}
        db.execSQL("PRAGMA synchronous=FULL");
        db.beginTransaction();
        try{
            db.execSQL("CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)");
            for(int i=0;i<migrations.length();i++){
                JSONObject group=migrations.getJSONObject(i);
                String name=group.getString("name");
                if(DatabaseUtils.longForQuery(db,"SELECT count(*) FROM local_migrations WHERE name=?",new String[]{name})>0)continue;
                JSONArray sql=group.getJSONArray("statements");
                for(int j=0;j<sql.length();j++){
                    String statement=sql.getString(j).replace("unixepoch()","CAST(strftime('%s','now') AS INTEGER)");
                    if(!hasJson&&statement.startsWith("CREATE TRIGGER inventory_identity")){
                        statement=statement.substring(0,statement.indexOf(" OR json_extract"))+" THEN RAISE(ABORT,'INVENTORY_SCOPE') END; END;";
                    }
                    db.execSQL(statement);
                }
                db.execSQL("INSERT INTO local_migrations VALUES(?)",new Object[]{name});
            }
            if(DatabaseUtils.longForQuery(db,"SELECT count(*) FROM desktop_workspace",null)==0){
                if(DatabaseUtils.longForQuery(db,"SELECT count(*) FROM users",null)!=0)throw new IOException("未知用户数据");
                String owner=UUID.randomUUID().toString().replace("-","");
                db.execSQL("INSERT INTO users(id,username,password,created_at) VALUES(?,?,?,?)",new Object[]{owner,"本机工作区","",Instant.now().toString()});
                db.execSQL("INSERT INTO desktop_workspace VALUES(1,?)",new Object[]{owner});
            }
            db.setTransactionSuccessful();
        }finally{db.endTransaction();}
    }
    private static String statement(JSONObject command,boolean write)throws Exception{
        String sql=command.getString("sql").trim();
        String upper=sql.toUpperCase(Locale.ROOT);
        boolean valid=write?upper.matches("(?s)^(INSERT|UPDATE|DELETE)\\s.*"):upper.matches("(?s)^SELECT\\s.*");
        if(!valid||sql.contains(";")||upper.contains("SQLITE_")||upper.contains("PRAGMA")||upper.contains("LOAD_EXTENSION"))throw new IllegalArgumentException("受限操作");
        return sql;
    }
    private static Object[] values(JSONObject command)throws Exception{
        JSONArray parameters=command.getJSONArray("args");
        Object[] result=new Object[parameters.length()];
        for(int j=0;j<result.length;j++)result[j]=parameters.isNull(j)?null:parameters.get(j);
        return result;
    }
    private JSONArray select(JSONObject command,boolean one)throws Exception{
        String sql=statement(command,false);
        Object[] args=values(command);
        JSONArray items=new JSONArray();
        try(Cursor rows=db.rawQueryWithFactory((database,driver,table,query)->{
            for(int i=0;i<args.length;i++)DatabaseUtils.bindObjectToProgram(query,i+1,args[i]);
            return new SQLiteCursor(driver,table,query);
        },sql,null,null)){
            String[] keys=rows.getColumnNames();
            while(rows.moveToNext()){
                JSONObject row=new JSONObject();
                for(int col=0;col<keys.length;col++){
                    switch(rows.getType(col)){
                        case Cursor.FIELD_TYPE_NULL:row.put(keys[col],JSONObject.NULL);break;
                        case Cursor.FIELD_TYPE_INTEGER:row.put(keys[col],rows.getLong(col));break;
                        case Cursor.FIELD_TYPE_FLOAT:row.put(keys[col],rows.getDouble(col));break;
                        default:row.put(keys[col],rows.getString(col));
                    }
                }
                items.put(row);
                if(one)break;
            }
        }
        return items;
    }
    synchronized String execute(String kind,String input)throws Exception{
        if(closing)throw new IOException("工作区正在切换");
        JSONArray commands=new JSONArray(input),result=new JSONArray();
        if(kind.equals("write")){
            db.beginTransaction();
            try{
                for(int i=0;i<commands.length();i++){
                    JSONObject command=commands.getJSONObject(i);
                    String sql=statement(command,true);
                    Object[] args=values(command);
                    verifyLot(sql,args);
                    try(SQLiteStatement prepared=db.compileStatement(sql)){
                        for(int j=0;j<args.length;j++)DatabaseUtils.bindObjectToProgram(prepared,j+1,args[j]);
                        int changes=prepared.executeUpdateDelete();
                        result.put(new JSONObject().put("meta",new JSONObject().put("changes",changes)));
                    }
                }
                db.setTransactionSuccessful();
            }finally{db.endTransaction();}
        }else result=select(commands.getJSONObject(0),kind.equals("first"));
        return new JSONObject().put("value",result).toString();
    }
    private static String schema(SQLiteDatabase source){
        return DatabaseUtils.stringForQuery(source,"SELECT group_concat(sql, char(10)) FROM (SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name <> 'android_metadata' ORDER BY type,name)",null).replace("unixepoch()","CAST(strftime('%s','now') AS INTEGER)");
    }
    synchronized String verify(File input)throws Exception{
        try(SQLiteDatabase other=SQLiteDatabase.openDatabase(input.getPath(),null,SQLiteDatabase.OPEN_READONLY|SQLiteDatabase.NO_LOCALIZED_COLLATORS,corrupt->{throw new IllegalArgumentException("无效备份");})){
            if(DatabaseUtils.longForQuery(other,"PRAGMA application_id",null)!=APP_ID || !schema(db).equals(schema(other)))throw new IOException("备份类型或版本不匹配");
            if(!other.isDatabaseIntegrityOk())throw new IOException("文件校验失败");
            try(Cursor rows=other.rawQuery("PRAGMA foreign_key_check",null)){if(rows.moveToFirst())throw new IOException("关联不完整");}
            if(DatabaseUtils.longForQuery(other,"SELECT count(*) FROM users JOIN desktop_workspace ON users.id=owner WHERE disabled=0 AND singleton=1",null)!=1)throw new IOException("工作区无效");
            return "实验 "+DatabaseUtils.queryNumEntries(other,"entries")+" 条，快照 "+DatabaseUtils.queryNumEntries(other,"analyses")+" 份，附件 "+DatabaseUtils.queryNumEntries(other,"files","ready=1");
        }
    }
    synchronized String snapshot(File target)throws Exception{
        if(closing)throw new IOException();
        try(FileInputStream in=new FileInputStream(file);FileOutputStream out=new FileOutputStream(target)){
            copy(in,out);out.getFD().sync();
        }
        return verify(target);
    }
    synchronized void replace(File source)throws Exception{
        verify(source);
        File previous=new File(file.getParentFile(),"before-"+UUID.randomUUID()+".sqlite");
        snapshot(previous);
        closing=true;
        db.close();
        try{
            Files.move(source.toPath(),file.toPath(),StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
            open();
        }catch(Exception problem){
            if(db.isOpen())db.close();
            Files.copy(previous.toPath(),file.toPath(),StandardCopyOption.REPLACE_EXISTING);
            open();throw problem;
        }finally{closing=false;}
    }
    synchronized void close(){closing=true;if(db!=null&&db.isOpen())db.close();}
}
