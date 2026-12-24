cmake_minimum_required(VERSION 3.20)
project(AstrelisWindow LANGUAGES CXX)
if(NOT WIN32)
  message(FATAL_ERROR "Windows only")
endif()
add_library(window_outline SHARED outline.cpp win_delay_load_hook.cc)
target_compile_features(window_outline PRIVATE cxx_std_17)
target_include_directories(window_outline PRIVATE "${NODE_INCLUDE_DIR}")
target_compile_definitions(window_outline PRIVATE BUILDING_NODE_EXTENSION HOST_BINARY="node.exe")
target_link_libraries(window_outline PRIVATE "${NODE_LIBRARY}" user32 gdi32 dwmapi delayimp)
target_link_options(window_outline PRIVATE /DELAYLOAD:node.exe)
set_target_properties(window_outline PROPERTIES PREFIX "" SUFFIX ".node" MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# Spout2 senders for the live output pages (spout_output.cpp), with the part of
# the Spout2 SDK it uses (third_party/spout2).
set(SPOUT2 third_party/spout2)
add_library(spout_output SHARED spout_output.cpp win_delay_load_hook.cc
  ${SPOUT2}/SpoutFrameCount.cpp ${SPOUT2}/SpoutSenderNames.cpp ${SPOUT2}/SpoutSharedMemory.cpp ${SPOUT2}/SpoutUtils.cpp)
target_compile_features(spout_output PRIVATE cxx_std_17)
target_include_directories(spout_output PRIVATE "${NODE_INCLUDE_DIR}")
target_compile_definitions(spout_output PRIVATE BUILDING_NODE_EXTENSION NODE_GYP_MODULE_NAME=spout_output HOST_BINARY="node.exe" NOMINMAX)
target_link_libraries(spout_output PRIVATE "${NODE_LIBRARY}" d3d11 dxgi user32 gdi32 winmm delayimp)
target_link_options(spout_output PRIVATE /DELAYLOAD:node.exe)
set_target_properties(spout_output PROPERTIES PREFIX "" SUFFIX ".node" MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# Faces in covers (face_detect.cpp), by Windows.Media.FaceAnalysis.
add_library(face_detect SHARED face_detect.cpp win_delay_load_hook.cc)
target_compile_features(face_detect PRIVATE cxx_std_17)
target_include_directories(face_detect PRIVATE "${NODE_INCLUDE_DIR}")
target_compile_definitions(face_detect PRIVATE BUILDING_NODE_EXTENSION NODE_GYP_MODULE_NAME=face_detect HOST_BINARY="node.exe" NOMINMAX)
target_link_libraries(face_detect PRIVATE "${NODE_LIBRARY}" windowsapp delayimp)
target_link_options(face_detect PRIVATE /DELAYLOAD:node.exe)
set_target_properties(face_detect PROPERTIES PREFIX "" SUFFIX ".node" MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
