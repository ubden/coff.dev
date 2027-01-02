import { describe, expect, it } from 'vitest';
import { said } from './idf-station.ts';
import { ESP32, Lab } from './net-lab.ts';

/** cJSON.h: trees from texts and texts from trees. */

const run = (body: string, before = '') => {
  const lab = new Lab({ u: { item: ESP32, source: `#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include "esp_log.h"\n#include "cJSON.h"\nstatic const char *TAG = "app";\n${before}\nvoid app_main(void)\n{\n${body}\n}` } });
  lab.run(0.5);
  return lab;
};
const lines = (body: string, before = ''): string[] => said(run(body, before));

describe('cJSON.h', () => {
  it('builds a tree as the example does, and prints it in both ways', () => {
    expect(
      lines(`    cJSON *root;
    root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "version", "5.5");
    cJSON_AddNumberToObject(root, "cores", 2);
    cJSON_AddTrueToObject(root, "flag_true");
    cJSON_AddNullToObject(root, "nothing");
    const char *const days[] = { "Mon", "Tue" };
    cJSON_AddItemToObject(root, "days", cJSON_CreateStringArray(days, 2));
    cJSON *list = cJSON_AddArrayToObject(root, "list");
    for (int i = 0; i < 2; i++) {
        cJSON *item = cJSON_CreateObject();
        cJSON_AddNumberToObject(item, "t", 21.5 + i);
        cJSON_AddItemToArray(list, item);
    }
    cJSON_AddItemToObject(root, "empty", cJSON_CreateObject());
    char *my_json_string = cJSON_Print(root);
    ESP_LOGI(TAG, "%s", my_json_string);
    cJSON_free(my_json_string);
    char *flat = cJSON_PrintUnformatted(root);
    printf("%s\\n", flat);
    free(flat);
    cJSON_Delete(root);`),
    ).toEqual([
      'I {', '"version":\t"5.5",', '"cores":\t2,', '"flag_true":\ttrue,', '"nothing":\tnull,', '"days":\t["Mon", "Tue"],', '"list":\t[{', '"t":\t21.5', '}, {', '"t":\t22.5', '}],', '"empty":\t{', '}', '}',
      '{"version":"5.5","cores":2,"flag_true":true,"nothing":null,"days":["Mon","Tue"],"list":[{"t":21.5},{"t":22.5}],"empty":{}}',
    ]);
  });
  it('reads an answer of a server', () => {
    expect(
      lines(`    const char *text = "{\\"name\\":\\"\\\\u00c7am \\\\\\"1\\\\\\"\\",\\"Temp\\":-3.75,\\"big\\":5000000000,\\"on\\":true,\\"list\\":[1,2.5,3e2],\\"at\\":{\\"x\\":7}} ";
    cJSON *root = cJSON_Parse(text);
    if (root == NULL) { printf("no\\n"); return; }
    cJSON *name = cJSON_GetObjectItemCaseSensitive(root, "name");
    if (cJSON_IsString(name) && (name->valuestring != NULL)) printf("%s\\n", name->valuestring);
    printf("%.2f %d\\n", cJSON_GetObjectItem(root, "temp")->valuedouble, cJSON_GetObjectItem(root, "temp")->valueint);
    printf("%d\\n", cJSON_GetObjectItemCaseSensitive(root, "temp") == NULL);
    printf("%d %.0f\\n", cJSON_GetObjectItem(root, "big")->valueint, cJSON_GetObjectItem(root, "big")->valuedouble);
    printf("%d %d\\n", cJSON_IsTrue(cJSON_GetObjectItem(root, "on")), cJSON_HasObjectItem(root, "off"));
    const cJSON *one = NULL;
    double sum = 0;
    cJSON_ArrayForEach(one, cJSON_GetObjectItem(root, "list")) { sum += one->valuedouble; }
    printf("%.1f of %d\\n", sum, cJSON_GetArraySize(cJSON_GetObjectItem(root, "list")));
    printf("%d\\n", cJSON_GetObjectItem(cJSON_GetObjectItem(root, "at"), "x")->valueint);
    for (cJSON *c = root->child; c; c = c->next) printf("%s:%d ", c->string, c->type);
    printf("\\n");
    cJSON_Delete(root);`),
    ).toEqual(['Çam "1"', '-3.75 -3', '1', '2147483647 5000000000', '1 0', '303.5 of 3', '7', 'name:16 Temp:8 big:8 on:2 list:32 at:64']);
  });
  it('a broken text gives NULL, the place of it, and words for people', () => {
    const lab = run(`    cJSON *root = cJSON_Parse("{\\"a\\": 1, b: 2}");
    printf("%d\\n", root == NULL);
    const char *error_ptr = cJSON_GetErrorPtr();
    if (error_ptr != NULL) printf("Error before: %s\\n", error_ptr);
    printf("%d %d\\n", cJSON_Parse("[1,2,]") == NULL, cJSON_Parse("") == NULL);
    printf("%d\\n", cJSON_Parse("{} x") != NULL);
    printf("%d\\n", cJSON_ParseWithOpts("{} x", NULL, 1) == NULL);
    printf("%d\\n", cJSON_GetObjectItem(NULL, "a") == NULL);`);
    expect(said(lab)).toEqual(['1', 'Error before: b: 2}', '1 1', '1', '1', '1']);
    expect(lab.notes()).toContain('root == NULL');
  });
  it('takes out, puts in and changes', () => {
    expect(
      lines(`    cJSON *a = cJSON_Parse("[1,2,3,4]");
    cJSON *two = cJSON_DetachItemFromArray(a, 1);
    cJSON_DeleteItemFromArray(a, 0);
    cJSON_InsertItemInArray(a, 0, two);
    cJSON_AddItemToArray(a, cJSON_CreateNumber(0.1));
    cJSON_ReplaceItemInArray(a, 1, cJSON_CreateString("three"));
    show(a);
    cJSON_DeleteItemFromArray(a, 3);
    cJSON_AddItemToArray(a, cJSON_CreateBool(0));
    show(a);
    cJSON *o = cJSON_Parse("{\\"x\\":1,\\"y\\":2}");
    cJSON *copy = cJSON_Duplicate(o, 1);
    cJSON_SetNumberValue(cJSON_GetObjectItem(o, "x"), 9.5);
    cJSON_ReplaceItemInObject(o, "y", cJSON_CreateTrue());
    cJSON_DeleteItemFromObject(o, "z");
    show(o);
    show(copy);
    printf("%d %d\\n", cJSON_Compare(copy, cJSON_Parse("{\\"y\\":2,\\"x\\":1}"), 1), cJSON_Compare(copy, o, 1));
    char small[4], big[40];
    printf("%d ", cJSON_PrintPreallocated(o, small, sizeof(small), 0));
    printf("%d %s\\n", cJSON_PrintPreallocated(o, big, sizeof(big), 0), big);
    show(cJSON_CreateNumber(1.0 / 3));
    show(cJSON_CreateNumber(1e21));
    show(cJSON_CreateNumber(0.000012));`, 'static void show(const cJSON *c) { char *t = cJSON_PrintUnformatted(c); printf("%s\\n", t); free(t); }'),
    ).toEqual(['[2,"three",4,0.1]', '[2,"three",4,false]', '{"x":9.5,"y":true}', '{"x":1,"y":2}', '1 0', '0 1 {"x":9.5,"y":true}', '0.33333333333333331', '1e+21', '1.2e-05']);
  });
});
