"""Pull B08141: b08141_workers_vehicles.  Usage: python pull_b08141.py [--years 2023,2024] [--geos state,county,place,zcta]"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import acs_engine, specs

if __name__ == '__main__':
    acs_engine.main(specs.SPECS['b08141'])
