# Conventus OBS plugin: each tournament commentator as an OBS audio source, from the Stream Tech's Conventus launcher.
# Design: ../docs/superpowers/specs/2026-12-20-obs-commentary-design.md. Build steps: README.md.
cmake_minimum_required(VERSION 3.16)
project(conventus-obs VERSION 0.1.0 LANGUAGES C)

find_package(libobs REQUIRED)
find_package(obs-frontend-api QUIET)

add_library(conventus-obs MODULE
  src/plugin-main.c
  src/cv-link.c
  src/cv-json.c
  src/cv-sha256.c)
target_link_libraries(conventus-obs PRIVATE OBS::libobs)
if(TARGET OBS::obs-frontend-api)
  target_link_libraries(conventus-obs PRIVATE OBS::obs-frontend-api)
  target_compile_definitions(conventus-obs PRIVATE CV_FRONTEND)   # the Tools menu item
endif()
if(WIN32)
  target_link_libraries(conventus-obs PRIVATE ws2_32 bcrypt)
  target_compile_definitions(conventus-obs PRIVATE _CRT_SECURE_NO_WARNINGS)
else()
  find_package(Threads REQUIRED)
  target_link_libraries(conventus-obs PRIVATE Threads::Threads m)
endif()
set_target_properties(conventus-obs PROPERTIES PREFIX "")

# the link on its own, against a running launcher bridge (test/interop.mjs)
add_executable(cv-link-test test/link_test.c src/cv-link.c src/cv-json.c src/cv-sha256.c)
if(WIN32)
  target_link_libraries(cv-link-test PRIVATE ws2_32 bcrypt)
else()
  target_link_libraries(cv-link-test PRIVATE Threads::Threads)
endif()

# Install layout OBS 28+ reads on Windows: obs-plugins/64bit/conventus-obs.dll and data/obs-plugins/conventus-obs/
if(WIN32)
  install(TARGETS conventus-obs LIBRARY DESTINATION obs-plugins/64bit RUNTIME DESTINATION obs-plugins/64bit)
  install(DIRECTORY data/ DESTINATION data/obs-plugins/conventus-obs)
else()
  install(TARGETS conventus-obs LIBRARY DESTINATION lib/obs-plugins)
  install(DIRECTORY data/ DESTINATION share/obs/obs-plugins/conventus-obs)
endif()
