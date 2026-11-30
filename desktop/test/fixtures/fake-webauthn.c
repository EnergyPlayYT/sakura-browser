// Nachbau von webauthn.dll für Tests unter Linux (gleiche Strukturen wie Windows x64)
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
typedef uint16_t WCHAR;
typedef struct { uint32_t c; void *p; } LIST;
typedef struct { uint32_t dwVersion; WCHAR *pwszId, *pwszName, *pwszIcon; } RP;
typedef struct { uint32_t dwVersion, cbId; uint8_t *pbId; WCHAR *pwszName, *pwszIcon, *pwszDisplayName; } USER;
typedef struct { uint32_t dwVersion; WCHAR *type; int32_t lAlg; } PARAM;
typedef struct { uint32_t c; PARAM *p; } PARAMS;
typedef struct { uint32_t dwVersion, cb; uint8_t *pb; WCHAR *alg; } CLIENT;
typedef struct { uint32_t dwVersion, cbId; uint8_t *pbId; WCHAR *type; uint32_t dwTransports; } CRED_EX;
typedef struct { uint32_t c; CRED_EX **pp; } CRED_LIST;
typedef struct { uint32_t cbFirst; uint8_t *pbFirst; uint32_t cbSecond; uint8_t *pbSecond; } SALT;
typedef struct { uint32_t cbCredID; uint8_t *pbCredID; SALT *salt; } CRED_SALT;
typedef struct { SALT *global; uint32_t c; CRED_SALT *list; } SALT_VALUES;
typedef struct { uint32_t dwVersion, dwTimeout; LIST creds, exts; uint32_t attach; int32_t reqRk; uint32_t uv, att, flags; void *cancel; CRED_LIST *exclude; uint32_t ent, lb; int32_t prefRk, priv, prf; } MAKE_OPT;
typedef struct { uint32_t dwVersion, dwTimeout; LIST creds, exts; uint32_t attach, uv, flags; WCHAR *appid; int32_t *pbAppid; void *cancel; CRED_LIST *allow; uint32_t lbop, cblb; uint8_t *pblb; SALT_VALUES *salts; int32_t priv; } GET_OPT;
typedef struct { uint32_t dwVersion; WCHAR *fmt; uint32_t cbAD; uint8_t *pbAD; uint32_t cbAtt; uint8_t *pbAtt; uint32_t decT; void *dec; uint32_t cbObj; uint8_t *pbObj; uint32_t cbId; uint8_t *pbId; LIST exts; uint32_t used; int32_t ep, lb, rk, prf; uint32_t cbU; uint8_t *pbU; } ATT;
typedef struct { uint32_t dwVersion, cbId; uint8_t *pbId; WCHAR *type; } CRED;
typedef struct { uint32_t dwVersion, cbAD; uint8_t *pbAD; uint32_t cbSig; uint8_t *pbSig; CRED cred; uint32_t cbUser; uint8_t *pbUser; LIST exts; uint32_t cbLB; uint8_t *pbLB; uint32_t lbst; SALT *hmac; uint32_t used; uint32_t cbU; uint8_t *pbU; } ASR;

static char LOG[65536]; static int L = 0; static uint32_t API = 7; static int32_t HR = 0;
static uint8_t AD[2048], OBJ[2048], ID[256], SIG[256], UID[128], H1[32], H2[32]; static uint32_t nAD, nOBJ, nID, nSIG, nUID, nH1, nH2, USED = 16, RK = 1, PRF = 1, VER = 99;
static void p(const char *f, ...) { __builtin_va_list a; __builtin_va_start(a, f); L += vsnprintf(LOG + L, sizeof LOG - L, f, a); __builtin_va_end(a); }
static void hex(const char *k, const uint8_t *b, uint32_t n) { p("\"%s\":\"", k); for (uint32_t i = 0; i < n && b; i++) p("%02x", b[i]); p("\","); }
static void ws(const char *k, const WCHAR *w) { p("\"%s\":\"", k); if (w) for (; *w; w++) p("%c", (char)*w); p("\","); }
static void creds(const char *k, CRED_LIST *l) { p("\"%s\":[", k); if (l) for (uint32_t i = 0; i < l->c; i++) { p("{"); hex("id", l->pp[i]->pbId, l->pp[i]->cbId); ws("type", l->pp[i]->type); p("\"tr\":%u}%s", l->pp[i]->dwTransports, i + 1 < l->c ? "," : ""); } p("],"); }
static void salt(const char *k, SALT *s) { p("\"%s\":{", k); if (s) { hex("first", s->pbFirst, s->cbFirst); hex("second", s->pbSecond, s->cbSecond); } p("\"_\":0},"); }

const char *FakeLog(void) { return LOG; }
void FakeSetApi(uint32_t v, int32_t hr, uint32_t outVer) { API = v; HR = hr; VER = outVer; }
void FakeSetOut(const uint8_t *ad, uint32_t nad, const uint8_t *obj, uint32_t nobj, const uint8_t *id, uint32_t nid, const uint8_t *sig, uint32_t nsig, const uint8_t *uid, uint32_t nuid, const uint8_t *h1, uint32_t nh1, const uint8_t *h2, uint32_t nh2, uint32_t used, uint32_t rk, uint32_t prf) {
  memcpy(AD, ad, nAD = nad); memcpy(OBJ, obj, nOBJ = nobj); memcpy(ID, id, nID = nid); memcpy(SIG, sig, nSIG = nsig); memcpy(UID, uid, nUID = nuid); memcpy(H1, h1, nH1 = nh1); memcpy(H2, h2, nH2 = nh2); USED = used; RK = rk; PRF = prf; }
uint32_t WebAuthNGetApiVersionNumber(void) { return API; }
int32_t WebAuthNIsUserVerifyingPlatformAuthenticatorAvailable(int32_t *b) { *b = 1; return 0; }
int32_t WebAuthNGetCancellationId(uint8_t *g) { memset(g, 7, 16); return 0; }
int32_t WebAuthNCancelCurrentOperation(uint8_t *g) { return 0; }
static WCHAR NA[] = {'N','o','t','A','l','l','o','w','e','d','E','r','r','o','r',0};
WCHAR *WebAuthNGetErrorName(int32_t hr) { return NA; }
int32_t WebAuthNAuthenticatorMakeCredential(intptr_t hwnd, RP *rp, USER *u, PARAMS *ps, CLIENT *c, MAKE_OPT *o, ATT **out) {
  L = 0; p("{\"fn\":\"make\",\"hwnd\":%ld,", (long)hwnd); ws("rpId", rp->pwszId); ws("rpName", rp->pwszName); hex("userId", u->pbId, u->cbId); ws("userName", u->pwszName); ws("userDisplay", u->pwszDisplayName);
  p("\"algs\":["); for (uint32_t i = 0; i < ps->c; i++) p("%d%s", ps->p[i].lAlg, i + 1 < ps->c ? "," : ""); p("],");
  hex("cd", c->pb, c->cb); ws("hash", c->alg);
  p("\"ver\":%u,\"timeout\":%u,\"attach\":%u,\"reqRk\":%d,\"uv\":%u,\"att\":%u,\"cancel\":%d,\"prefRk\":%d,\"priv\":%d,\"prf\":%d,", o->dwVersion, o->dwTimeout, o->attach, o->reqRk, o->uv, o->att, o->cancel != 0, o->prefRk, o->priv, o->prf);
  creds("exclude", o->exclude); p("\"end\":1}");
  if (HR) return HR;
  ATT *a = calloc(1, sizeof(ATT)); a->dwVersion = VER < 6 ? VER : 6; a->cbAD = nAD; a->pbAD = AD; a->cbObj = nOBJ; a->pbObj = OBJ; a->cbId = nID; a->pbId = ID; a->used = USED; a->rk = RK; a->prf = PRF;
  *out = a; return 0; }
int32_t WebAuthNAuthenticatorGetAssertion(intptr_t hwnd, WCHAR *rpId, CLIENT *c, GET_OPT *o, ASR **out) {
  L = 0; p("{\"fn\":\"get\",\"hwnd\":%ld,", (long)hwnd); ws("rpId", rpId); hex("cd", c->pb, c->cb);
  p("\"ver\":%u,\"timeout\":%u,\"uv\":%u,\"flags\":%u,\"cancel\":%d,\"priv\":%d,", o->dwVersion, o->dwTimeout, o->uv, o->flags, o->cancel != 0, o->priv);
  creds("allow", o->allow);
  if (o->salts) { salt("global", o->salts->global); p("\"byCred\":["); for (uint32_t i = 0; i < o->salts->c; i++) { p("{"); hex("id", o->salts->list[i].pbCredID, o->salts->list[i].cbCredID); salt("salt", o->salts->list[i].salt); p("\"_\":0}%s", i + 1 < o->salts->c ? "," : ""); } p("],"); }
  p("\"end\":1}");
  if (HR) return HR;
  ASR *a = calloc(1, sizeof(ASR)); a->dwVersion = VER < 5 ? VER : 5; a->cbAD = nAD; a->pbAD = AD; a->cbSig = nSIG; a->pbSig = SIG; a->cred.cbId = nID; a->cred.pbId = ID; a->cbUser = nUID; a->pbUser = UID; a->used = USED;
  if (nH1) { SALT *s = calloc(1, sizeof(SALT)); s->cbFirst = nH1; s->pbFirst = H1; s->cbSecond = nH2; s->pbSecond = nH2 ? H2 : 0; a->hmac = s; }
  *out = a; return 0; }
void WebAuthNFreeCredentialAttestation(ATT *a) { free(a); }
void WebAuthNFreeAssertion(ASR *a) { if (a) free(a->hmac); free(a); }
