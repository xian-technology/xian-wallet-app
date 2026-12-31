// Preload this to give the wallet a graphics card whose driver does not start:
// WebKit finds a render node, but its GBM display fails to initialize.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <epoxy/egl.h>
#include <gbm.h>
#include <string.h>
#include <xf86drm.h>

#define NODE "/dev/null"
#ifndef EGL_DRM_RENDER_NODE_FILE_EXT
#define EGL_DRM_RENDER_NODE_FILE_EXT 0x3377
#endif

static char card;
static char *nodes[DRM_NODE_MAX] = {NODE, NODE, NODE};
static drmDevice device = {
    .nodes = nodes,
    .available_nodes = 1 << DRM_NODE_PRIMARY | 1 << DRM_NODE_RENDER,
};

// Mesa lists the same devices, but would look into the card. Hide it there.
static int from_webkit(void *caller) {
  Dl_info library;
  return dladdr(caller, &library) && strstr(library.dli_fname, "libwebkit2gtk");
}

int drmGetDevices2(uint32_t flags, drmDevicePtr devices[], int max) {
  if (!from_webkit(__builtin_return_address(0))) return 0;
  if (devices && max > 0) devices[0] = &device;
  return 1;
}
void drmFreeDevices(drmDevicePtr devices[], int count) {}

struct gbm_device *gbm_create_device(int fd) { return (struct gbm_device *)&card; }
void gbm_device_destroy(struct gbm_device *gbm) {}

static void *real(const char *name) {
  return dlsym(dlopen("libEGL.so.1", RTLD_LAZY), name);
}

static EGLDisplay display(EGLenum platform, void *native, const EGLAttrib *attributes) {
  if (native == &card) return &card;
  return ((PFNEGLGETPLATFORMDISPLAYPROC)real("eglGetPlatformDisplay"))(platform, native, attributes);
}
static EGLDisplay display_ext(EGLenum platform, void *native, const EGLint *attributes) {
  return display(platform, native, NULL);
}
static EGLBoolean initialize(EGLDisplay dpy, EGLint *major, EGLint *minor) {
  if (dpy == &card) return EGL_FALSE;
  return ((PFNEGLINITIALIZEPROC)real("eglInitialize"))(dpy, major, minor);
}
static const char *device_string(EGLDeviceEXT dev, EGLint name) {
  if (name == EGL_DRM_RENDER_NODE_FILE_EXT) return NODE;
  PFNEGLGETPROCADDRESSPROC find = real("eglGetProcAddress");
  return ((PFNEGLQUERYDEVICESTRINGEXTPROC)find("eglQueryDeviceStringEXT"))(dev, name);
}

// libepoxy exports its functions as pointers.
PFNEGLQUERYDEVICESTRINGEXTPROC epoxy_eglQueryDeviceStringEXT = device_string;
PFNEGLGETPLATFORMDISPLAYPROC epoxy_eglGetPlatformDisplay = display;
PFNEGLGETPLATFORMDISPLAYEXTPROC epoxy_eglGetPlatformDisplayEXT = display_ext;
PFNEGLINITIALIZEPROC epoxy_eglInitialize = initialize;
